"use client";

import { useActionState } from "react";
import { useI18n } from "@/i18n/client";
import { connectShopify, type ShopifyConnectState } from "./shopify-actions";

export function ShopifyConnectForm() {
  const { t } = useI18n();
  const [state, action, pending] = useActionState<ShopifyConnectState, FormData>(connectShopify, undefined);
  return (
    <form action={action} className="space-y-2">
      <label className="block">
        <span className="label">{t.shopify.shopLabel}</span>
        <div className="flex gap-2">
          <input name="shop" required dir="ltr" placeholder="my-store.myshopify.com" className="input flex-1 font-mono" />
          <button type="submit" disabled={pending} className="btn-primary">{pending ? t.shopify.connecting : t.shopify.connect}</button>
        </div>
        <span className="hint">{t.shopify.shopHint}</span>
      </label>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
    </form>
  );
}
