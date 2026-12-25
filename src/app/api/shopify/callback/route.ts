import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { appBaseUrl, SHOPIFY_STATE_COOKIE } from "@/lib/app-url";
import { getCurrentSeller } from "@/lib/seller";
import {
  exchangeCode,
  isShopDomain,
  loadConnection,
  markError,
  registerWebhooks,
  shopifyEnabled,
  shopifyGraphql,
  tokenColumns,
  verifyOAuthQuery,
} from "@/lib/shopify";
import { createAdminClient } from "@/lib/supabase/admin";

/** Shopify sends the seller back here after they approve Qualead on their store. */
export async function GET(request: NextRequest) {
  const base = await appBaseUrl();
  const back = (query: string) => NextResponse.redirect(new URL(`/dashboard/settings?${query}#shopify`, base));
  if (!shopifyEnabled()) return back("shopify_error=disabled");

  const p = request.nextUrl.searchParams;
  const shop = p.get("shop");
  const code = p.get("code");
  if (!isShopDomain(shop) || !code || !verifyOAuthQuery(p)) return back("shopify_error=invalid");

  // The state must match the one set when this seller clicked "Connect" (CSRF protection).
  const jar = await cookies();
  const expected = jar.get(SHOPIFY_STATE_COOKIE)?.value ?? "";
  jar.delete(SHOPIFY_STATE_COOKIE);
  const state = p.get("state") ?? "";
  if (!expected || expected.length !== state.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(state))) {
    return back("shopify_error=state");
  }

  const { seller } = await getCurrentSeller(); // redirects to /login when signed out
  const db = createAdminClient();
  const { data: other } = await db.from("shopify_connections").select("seller_id").eq("shop_domain", shop).maybeSingle();
  if (other && other.seller_id !== seller.id) return back("shopify_error=taken");

  try {
    const tokens = await exchangeCode(shop, code);
    const { error } = await db.from("shopify_connections").upsert(
      {
        seller_id: seller.id,
        shop_domain: shop,
        ...tokenColumns(tokens),
        last_error: null,
        last_error_at: null,
        connected_at: new Date().toISOString(),
      },
      { onConflict: "seller_id" },
    );
    if (error) throw new Error(error.message);

    const conn = await loadConnection(seller.id);
    if (!conn) throw new Error("Connection not saved");
    const info = await shopifyGraphql<{ shop: { name: string; currencyCode: string } }>(conn, `{ shop { name currencyCode } }`);
    await db.from("shopify_connections").update({ shop_name: info.shop.name, shop_currency: info.shop.currencyCode }).eq("seller_id", seller.id);

    const hookErrors = await registerWebhooks(conn, `${base}/api/shopify/webhook`);
    if (hookErrors.length) await markError(seller.id, `Webhook setup: ${hookErrors.join("; ")}`);
  } catch (e) {
    console.error("[shopify/callback]", e);
    return back(`shopify_error=failed&detail=${encodeURIComponent(e instanceof Error ? e.message.slice(0, 200) : "")}`);
  }
  return back("shopify=connected");
}
