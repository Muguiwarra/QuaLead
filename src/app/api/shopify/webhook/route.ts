import { after } from "next/server";
import { importShopifyOrder, type ShopifyOrderPayload } from "@/lib/shopify-sync";
import { shopifyEnabled, verifyWebhook } from "@/lib/shopify";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ShopifyConnection } from "@/lib/types";

export const maxDuration = 60;

/**
 * Every Shopify webhook for Qualead's app: new orders, uninstalls and the mandatory privacy (compliance) topics.
 * Signed with the app's client secret; invalid signatures get 401, as Shopify requires.
 */
export async function POST(request: Request) {
  if (!shopifyEnabled()) return new Response("Not configured", { status: 404 });
  const raw = await request.text();
  if (!verifyWebhook(raw, request.headers.get("x-shopify-hmac-sha256"))) return new Response("Unauthorized", { status: 401 });

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("Bad payload", { status: 400 });
  }
  const topic = request.headers.get("x-shopify-topic") ?? "";
  const shop = (request.headers.get("x-shopify-shop-domain") ?? "").toLowerCase();

  const db = createAdminClient();
  const { data: conn } = await db.from("shopify_connections").select("*").eq("shop_domain", shop).maybeSingle<ShopifyConnection>();

  switch (topic) {
    case "orders/create":
      // Answer within Shopify's 5 s timeout; the import (and WhatsApp confirmation) runs afterwards.
      if (conn) after(() => importShopifyOrder(conn, payload as unknown as ShopifyOrderPayload).catch((e) => console.error("[shopify/webhook] import", e)));
      break;
    case "app/uninstalled":
    case "shop/redact":
      // Tokens are revoked: forget the connection (orders already imported stay in Qualead).
      if (conn) await db.from("shopify_connections").delete().eq("seller_id", conn.seller_id);
      break;
    case "customers/data_request":
    case "customers/redact":
      // Qualead stores what the seller's own customers shared on WhatsApp; handled by the platform team.
      console.info(`[shopify/webhook] ${topic} for ${shop}`, JSON.stringify(payload).slice(0, 500));
      break;
  }
  return new Response("ok");
}
