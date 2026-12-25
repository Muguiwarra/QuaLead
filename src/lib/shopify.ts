import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ShopifyConnection } from "@/lib/types";

export const SHOPIFY_SCOPES = "read_orders,write_orders,read_products";

/** Refresh the access token when it has less than this left. */
const REFRESH_MARGIN_MS = 5 * 60_000;

export const shopifyEnabled = () => !!env.shopifyClientId() && !!process.env.SHOPIFY_CLIENT_SECRET;

const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
export const isShopDomain = (v: unknown): v is string => typeof v === "string" && SHOP_RE.test(v);

/** Accepts "my-store", "my-store.myshopify.com" or "https://my-store.myshopify.com/admin". */
export function normalizeShopDomain(input: string): string | null {
  let v = input.trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0];
  if (/^admin\.shopify\.com$/.test(v)) {
    // https://admin.shopify.com/store/<handle>
    const m = /\/store\/([a-z0-9-]+)/.exec(input.toLowerCase());
    v = m ? m[1] : "";
  }
  if (v && !v.includes(".")) v = `${v}.myshopify.com`;
  return isShopDomain(v) ? v : null;
}

export function authorizeUrl(shop: string, state: string, redirectUri: string) {
  const q = new URLSearchParams({
    client_id: env.shopifyClientId()!,
    scope: SHOPIFY_SCOPES,
    redirect_uri: redirectUri,
    state,
  });
  return `https://${shop}/admin/oauth/authorize?${q}`;
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** OAuth redirect: hex HMAC-SHA256 of the other query params, sorted, joined as k=v&k=v. */
export function verifyOAuthQuery(params: URLSearchParams): boolean {
  const hmac = params.get("hmac");
  if (!hmac) return false;
  const message = [...params.entries()]
    .filter(([k]) => k !== "hmac" && k !== "signature")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const digest = createHmac("sha256", env.shopifyClientSecret()).update(message).digest("hex");
  return safeEqual(digest, hmac);
}

/** Webhooks: base64 HMAC-SHA256 of the raw body. */
export function verifyWebhook(rawBody: string, hmacHeader: string | null): boolean {
  if (!hmacHeader) return false;
  const digest = createHmac("sha256", env.shopifyClientSecret()).update(rawBody, "utf8").digest("base64");
  return safeEqual(digest, hmacHeader);
}

interface TokenResponse {
  access_token: string;
  scope?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}

async function tokenRequest(shop: string, body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: env.shopifyClientId()!, client_secret: env.shopifyClientSecret(), ...body }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse & { error?: string; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw Object.assign(new Error(`Shopify token request failed (${res.status}): ${json.error_description ?? json.error ?? "no token"}`), {
      status: res.status,
      invalidGrant: json.error === "invalid_grant",
    });
  }
  return json;
}

/** Columns to store for a token pair (expiring offline token, required for new apps). */
export function tokenColumns(t: TokenResponse) {
  const now = Date.now();
  return {
    access_token_enc: encryptSecret(t.access_token),
    access_token_expires_at: t.expires_in ? new Date(now + t.expires_in * 1000).toISOString() : null,
    refresh_token_enc: t.refresh_token ? encryptSecret(t.refresh_token) : null,
    refresh_token_expires_at: t.refresh_token_expires_in ? new Date(now + t.refresh_token_expires_in * 1000).toISOString() : null,
    ...(t.scope ? { scopes: t.scope } : {}),
  };
}

export function exchangeCode(shop: string, code: string) {
  return tokenRequest(shop, { code, expiring: "1" });
}

/** A valid access token, refreshed (and saved) when it's about to expire. */
async function accessToken(conn: ShopifyConnection): Promise<string> {
  const expiresAt = conn.access_token_expires_at ? Date.parse(conn.access_token_expires_at) : Infinity;
  if (expiresAt - REFRESH_MARGIN_MS > Date.now() || !conn.refresh_token_enc) return decryptSecret(conn.access_token_enc);

  const db = createAdminClient();
  // Another request may have refreshed it already.
  const { data: fresh } = await db.from("shopify_connections").select("*").eq("seller_id", conn.seller_id).single<ShopifyConnection>();
  if (fresh && fresh.access_token_expires_at && Date.parse(fresh.access_token_expires_at) - REFRESH_MARGIN_MS > Date.now()) {
    Object.assign(conn, fresh);
    return decryptSecret(fresh.access_token_enc);
  }

  try {
    const t = await tokenRequest(conn.shop_domain, { grant_type: "refresh_token", refresh_token: decryptSecret(conn.refresh_token_enc) });
    const cols = tokenColumns(t);
    await db.from("shopify_connections").update({ ...cols, last_error: null, last_error_at: null }).eq("seller_id", conn.seller_id);
    Object.assign(conn, cols);
    return t.access_token;
  } catch (e) {
    if ((e as { invalidGrant?: boolean }).invalidGrant) {
      await markError(conn.seller_id, "Shopify access expired: reconnect your store in Settings.");
    }
    throw e;
  }
}

export async function markError(sellerId: string, error: string | null) {
  await createAdminClient()
    .from("shopify_connections")
    .update({ last_error: error?.slice(0, 500) ?? null, last_error_at: error ? new Date().toISOString() : null })
    .eq("seller_id", sellerId);
}

export class ShopifyError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** GraphQL Admin API call. Throws on HTTP or GraphQL errors (not on userErrors: check those). */
export async function shopifyGraphql<T = Record<string, unknown>>(
  conn: ShopifyConnection,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const token = await accessToken(conn);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://${conn.shop_domain}/admin/api/${env.shopifyApiVersion()}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: T; errors?: unknown };
    const throttled =
      res.status === 429 ||
      (Array.isArray(json.errors) && json.errors.some((e: { extensions?: { code?: string } }) => e?.extensions?.code === "THROTTLED"));
    if (throttled && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      const msg = `Shopify refused the request (${res.status}). Reconnect your store in Settings.`;
      await markError(conn.seller_id, msg);
      throw new ShopifyError(msg, res.status);
    }
    if (!res.ok || json.errors || !json.data) {
      throw new ShopifyError(`Shopify API error (${res.status}): ${JSON.stringify(json.errors ?? json).slice(0, 300)}`, res.status);
    }
    return json.data;
  }
}

export async function loadConnection(sellerId: string): Promise<ShopifyConnection | null> {
  if (!shopifyEnabled()) return null;
  const { data } = await createAdminClient().from("shopify_connections").select("*").eq("seller_id", sellerId).maybeSingle<ShopifyConnection>();
  return data;
}

export const WEBHOOK_TOPICS = ["ORDERS_CREATE", "APP_UNINSTALLED"] as const;

/** Subscribes the shop to the webhooks Qualead needs (safe to call again: duplicates are ignored). */
export async function registerWebhooks(conn: ShopifyConnection, uri: string): Promise<string[]> {
  const errors: string[] = [];
  for (const topic of WEBHOOK_TOPICS) {
    const data = await shopifyGraphql<{ webhookSubscriptionCreate: { userErrors: { message: string }[] } }>(
      conn,
      `mutation ($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { userErrors { message } }
      }`,
      { topic, sub: { uri, format: "JSON" } },
    );
    for (const e of data.webhookSubscriptionCreate.userErrors) {
      if (!/already been taken|already exists/i.test(e.message)) errors.push(`${topic}: ${e.message}`);
    }
  }
  return errors;
}

/** "gid://shopify/Order/123" → "123" */
export const legacyId = (gid: string) => gid.split("/").pop() ?? gid;
export const orderGid = (id: string) => (id.startsWith("gid://") ? id : `gid://shopify/Order/${id}`);
