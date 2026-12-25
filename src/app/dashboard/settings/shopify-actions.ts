"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getI18n } from "@/i18n/server";
import { appBaseUrl, SHOPIFY_STATE_COOKIE } from "@/lib/app-url";
import { getCurrentSeller } from "@/lib/seller";
import { authorizeUrl, normalizeShopDomain, shopifyEnabled } from "@/lib/shopify";
import { createAdminClient } from "@/lib/supabase/admin";

const PATH = "/dashboard/settings";

export type ShopifyConnectState = { error?: string } | undefined;

/** Sends the seller to Shopify to approve Qualead on their store. */
export async function connectShopify(_prev: ShopifyConnectState, formData: FormData): Promise<ShopifyConnectState> {
  const [, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  if (!shopifyEnabled()) return { error: t.shopify.errors.disabled };
  const shop = normalizeShopDomain(String(formData.get("shop") ?? ""));
  if (!shop) return { error: t.shopify.errors.invalidShop };

  const state = randomBytes(24).toString("hex");
  (await cookies()).set(SHOPIFY_STATE_COOKIE, state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax", // sent on Shopify's top-level redirect back to us
    path: "/api/shopify",
    maxAge: 600,
  });
  redirect(authorizeUrl(shop, state, `${await appBaseUrl()}/api/shopify/callback`));
}

export async function saveShopifyOptions(formData: FormData) {
  const { seller } = await getCurrentSeller();
  await createAdminClient()
    .from("shopify_connections")
    .update({ import_orders: formData.get("import_orders") === "on", export_orders: formData.get("export_orders") === "on" })
    .eq("seller_id", seller.id);
  revalidatePath(PATH);
}

/** Forgets the store in Qualead (the seller should also uninstall the app in their Shopify admin). */
export async function disconnectShopify() {
  const { seller } = await getCurrentSeller();
  await createAdminClient().from("shopify_connections").delete().eq("seller_id", seller.id);
  revalidatePath(PATH);
}
