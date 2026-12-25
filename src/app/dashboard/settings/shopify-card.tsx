import { SubmitButton } from "@/components/submit-button";
import { fmt, fmtDate } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { loadConnection, shopifyEnabled } from "@/lib/shopify";
import { SOURCE_TAGS, STATUS_TAGS } from "@/lib/shopify-sync";
import { disconnectShopify, saveShopifyOptions } from "./shopify-actions";
import { ShopifyConnectForm } from "./shopify-connect-form";

const ERRORS = ["invalid", "state", "taken", "failed", "disabled"] as const;

export async function ShopifyCard({ sellerId, notice, error, detail }: { sellerId: string; notice?: string; error?: string; detail?: string }) {
  const { t, locale } = await getI18n();
  const enabled = shopifyEnabled();
  const conn = enabled ? await loadConnection(sellerId) : null;
  const errorKey = ERRORS.find((k) => k === error);

  return (
    <section id="shopify" className="card space-y-4 p-5">
      <div>
        <h2 className="font-medium">{t.shopify.title}</h2>
        <p className="text-sm text-zinc-500">{t.shopify.subtitle}</p>
      </div>

      {notice === "connected" && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t.shopify.connectedOk}</p>}
      {errorKey && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {t.shopify.errors[errorKey]}
          {errorKey === "failed" && detail && <span className="block text-xs">{detail}</span>}
        </p>
      )}

      {!enabled ? (
        <p className="text-sm text-zinc-500">{t.shopify.notConfigured}</p>
      ) : !conn ? (
        <ShopifyConnectForm />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-zinc-50 px-3 py-2 text-sm">
            <span>
              {fmt(t.shopify.connectedTo, { shop: conn.shop_name ?? conn.shop_domain })}{" "}
              <a href={`https://${conn.shop_domain}/admin/orders`} target="_blank" className="link font-mono text-xs">{conn.shop_domain}</a>
              <span className="block text-xs text-zinc-500">{fmt(t.shopify.since, { date: fmtDate(conn.connected_at, locale, "date") })}</span>
            </span>
            <form action={disconnectShopify}>
              <SubmitButton className="btn-danger px-2 py-1 text-xs" pendingText="…">{t.shopify.disconnect}</SubmitButton>
            </form>
          </div>
          {conn.last_error && (
            <p className="rounded-md bg-orange-50 px-3 py-2 text-sm text-orange-800">
              {fmt(t.shopify.lastError, { error: conn.last_error })}
              {conn.last_error_at && <span className="ms-1 text-xs">({fmtDate(conn.last_error_at, locale)})</span>}
            </p>
          )}

          <form action={saveShopifyOptions} className="space-y-3">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="import_orders" defaultChecked={conn.import_orders} className="mt-0.5 size-4" />
              <span>
                {t.shopify.importOrders}
                <span className="hint block">{t.shopify.importOrdersHint}</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="export_orders" defaultChecked={conn.export_orders} className="mt-0.5 size-4" />
              <span>
                {t.shopify.exportOrders}
                <span className="hint block">{t.shopify.exportOrdersHint}</span>
              </span>
            </label>
            <SubmitButton className="btn" pendingText={t.common.saving}>{t.common.save}</SubmitButton>
          </form>

          <div className="text-sm text-zinc-600">
            <p className="mb-1">{t.shopify.tagsInfo}</p>
            <div className="flex flex-wrap gap-1.5">
              {[...Object.values(STATUS_TAGS), ...Object.values(SOURCE_TAGS)].map((tag) => (
                <span key={tag} className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-700">{tag}</span>
              ))}
            </div>
          </div>
          <p className="text-xs text-zinc-500">{t.shopify.disconnectHint}</p>
        </>
      )}
    </section>
  );
}
