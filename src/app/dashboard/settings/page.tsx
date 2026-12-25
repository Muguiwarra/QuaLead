import { headers } from "next/headers";
import { SubmitButton } from "@/components/submit-button";
import { fmt, fmtDate } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { env } from "@/lib/env";
import { getCurrentSeller } from "@/lib/seller";
import type { WebhookDelivery } from "@/lib/types";
import { redeliver, regenerateWebhookSecret } from "./actions";
import { ApiKeyCard, SettingsForm, StatusWebhookForm, WhatsAppForm, type SafeSeller } from "./settings-form";
import { ShopifyCard } from "./shopify-card";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.settings.title };
}

export default async function SettingsPage({ searchParams }: PageProps<"/dashboard/settings">) {
  const sp = await searchParams;
  const param = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const [{ supabase, seller }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const h = await headers();
  const base = env.appUrl() ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;

  // Never send encrypted credentials to the browser.
  const { wa_access_token_enc, wa_app_secret_enc, ...rest } = seller;
  const safe: SafeSeller = { ...rest, has_access_token: !!wa_access_token_enc, has_app_secret: !!wa_app_secret_enc };

  const { data: deliveries } = await supabase
    .from("webhook_deliveries")
    .select("id, event, order_id, attempts, status_code, error, delivered_at, next_retry_at, created_at")
    .eq("seller_id", seller.id)
    .order("created_at", { ascending: false })
    .limit(15)
    .returns<WebhookDelivery[]>();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.settings.title}</h1>
        <p className="text-sm text-zinc-500">{t.settings.subtitle}</p>
      </div>

      <WhatsAppForm seller={safe} webhookUrl={`${base}/api/whatsapp/webhook/${seller.id}`} />
      <SettingsForm seller={safe} />
      <ShopifyCard sellerId={seller.id} notice={param("shopify")} error={param("shopify_error")} detail={param("detail")} />
      <ApiKeyCard prefix={seller.api_key_prefix} createdAt={seller.api_key_created_at} />

      <section className="card space-y-4 p-5">
        <div>
          <h2 className="font-medium">{t.settings.hookTitle}</h2>
          <p className="text-sm text-zinc-500">{t.settings.hookSubtitle}</p>
        </div>
        <StatusWebhookForm url={seller.status_webhook_url} secret={seller.status_webhook_secret} />
        <form action={regenerateWebhookSecret}>
          <SubmitButton className="text-xs text-zinc-500 underline" pendingText="…">{t.settings.regenerateSecret}</SubmitButton>
        </form>

        {!!deliveries?.length && (
          <div className="overflow-x-auto">
            <h3 className="mb-2 text-sm font-medium">{t.settings.recentDeliveries}</h3>
            <table className="min-w-full text-sm">
              <tbody className="divide-y divide-zinc-100">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 pe-3 whitespace-nowrap text-zinc-500">{fmtDate(d.created_at, locale)}</td>
                    <td className="py-2 pe-3 font-mono text-xs">{d.event}</td>
                    <td className="py-2 pe-3 font-mono text-xs">{d.order_id?.slice(0, 8).toUpperCase() ?? "—"}</td>
                    <td className="py-2 pe-3">
                      {d.delivered_at ? (
                        <span className="text-emerald-700">✓ {d.status_code}</span>
                      ) : (
                        <span className="text-red-600" title={d.error ?? ""}>
                          ✗ {d.status_code ?? ""} {d.error?.slice(0, 60)} {fmt(t.settings.attempts, { count: d.attempts })}
                          <span className="block text-xs text-zinc-500">
                            {d.next_retry_at ? fmt(t.settings.nextRetry, { time: fmtDate(d.next_retry_at, locale) }) : t.settings.gaveUp}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-end">
                      {!d.delivered_at && (
                        <form action={redeliver.bind(null, d.id)}>
                          <SubmitButton className="btn px-2 py-1 text-xs" pendingText="…">{t.common.retry}</SubmitButton>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
