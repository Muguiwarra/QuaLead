import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { ChannelBadge } from "@/components/channel-badge";
import { ConversationThread } from "@/components/conversation-thread";
import { Ltr } from "@/components/ltr";
import { StatusBadge } from "@/components/status-badge";
import { SubmitButton } from "@/components/submit-button";
import { fmt, fmtDate, intlLocale } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { isUuid } from "@/lib/api-auth";
import { loadThread } from "@/lib/conversation-data";
import { formatMoney } from "@/lib/orders";
import { getCurrentSeller } from "@/lib/seller";
import { loadConnection } from "@/lib/shopify";
import { orderChannel, type Order, type OrderItem } from "@/lib/types";
import { resendConfirmation, setStatus, syncShopify } from "./actions";

export default async function OrderPage({ params }: PageProps<"/dashboard/orders/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [{ supabase }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);

  const [{ data: order }, { data: items }] = await Promise.all([
    supabase.from("orders").select("*").eq("id", id).maybeSingle<Order>(),
    supabase.from("order_items").select("*").eq("order_id", id).order("created_at").returns<OrderItem[]>(),
  ]);
  if (!order) notFound();
  const [{ conversation, messages }, shopify] = await Promise.all([loadThread(supabase, order.conversation_id), loadConnection(order.seller_id)]);
  const money = (n: number | null) => formatMoney(n, order.currency, intlLocale(locale));

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={8} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/dashboard" className="text-sm text-zinc-500 hover:text-zinc-900">{t.order.back}</Link>
          <h1 className="mt-1 flex items-center gap-3 text-2xl font-semibold tracking-tight">
            {fmt(t.order.title, { ref: order.id.slice(0, 8).toUpperCase() })} <StatusBadge status={order.status} />
          </h1>
          <p className="text-sm text-zinc-500">
            <ChannelBadge channel={orderChannel(order)} />{" "}
            {order.source === "shopify" ? t.order.fromShopify : order.source === "api" ? t.order.fromShop : t.order.fromAi} · {fmtDate(order.created_at, locale, "datetime")}
            {order.external_id && <> · {t.order.shopRef} <span className="font-mono">{order.external_id}</span></>}
            {order.lead_id && <> · <Link href={`/dashboard/leads/${order.lead_id}`} className="link">{t.order.viewLead}</Link></>}
          </p>
          {order.status_reason && <p className="mt-1 text-sm text-orange-700">{order.status_reason}</p>}
          {shopify && (order.shopify_order_id || order.source === "whatsapp_agent") && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              {order.shopify_order_id ? (
                <a href={`https://${shopify.shop_domain}/admin/orders/${order.shopify_order_id}`} target="_blank" className="link">
                  {fmt(t.order.openInShopify, { name: order.shopify_order_name ?? `#${order.shopify_order_id}` })}
                </a>
              ) : (
                <span className="text-zinc-500">{t.order.notOnShopify}</span>
              )}
              <form action={syncShopify.bind(null, order.id)}>
                <SubmitButton className="btn px-2 py-0.5 text-xs" pendingText="…">
                  {order.shopify_order_id ? t.order.syncShopify : t.order.createOnShopify}
                </SubmitButton>
              </form>
              {order.shopify_sync_error && <span className="w-full text-xs text-red-600">{fmt(t.order.shopifyError, { error: order.shopify_sync_error })}</span>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <form action={resendConfirmation.bind(null, order.id)}>
            <SubmitButton className="btn" pendingText={t.common.sending}>{t.order.resend}</SubmitButton>
          </form>
          <form action={setStatus.bind(null, order.id, "confirmed")}>
            <SubmitButton className="btn" pendingText="…">{t.order.markConfirmed}</SubmitButton>
          </form>
          <form action={setStatus.bind(null, order.id, "cancelled")}>
            <SubmitButton className="btn-danger" pendingText="…">{t.order.markCancelled}</SubmitButton>
          </form>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="space-y-6">
          <section className="card p-5">
            <h2 className="mb-3 font-medium">{t.order.customer}</h2>
            <dl className="space-y-2 text-sm">
              <Row label={t.order.name}>{order.customer_name}</Row>
              <Row label={t.order.phone}>
                <a href={`https://wa.me/${order.customer_phone}`} target="_blank" className="link"><Ltr>+{order.customer_phone}</Ltr></a>
              </Row>
              <Row label={t.order.address}><span dir="auto" className="whitespace-pre-line">{order.customer_address}</span></Row>
              {order.note && <Row label={t.order.note}><span dir="auto">{order.note}</span></Row>}
            </dl>
          </section>
          <section className="card p-5">
            <h2 className="mb-3 font-medium">{t.order.items}</h2>
            <ul className="divide-y divide-zinc-100 text-sm">
              {items?.map((i) => (
                <li key={i.id} className="py-2">
                  <div className="flex justify-between gap-4">
                    <span>
                      {i.quantity} × {i.product_name}
                      {!i.product_id && <span className="ms-1 text-xs text-orange-600">{t.order.notInCatalog}</span>}
                    </span>
                    <span className="text-zinc-600">{i.unit_price != null ? money(Number(i.unit_price) * i.quantity) : "—"}</span>
                  </div>
                  {(i.properties ?? []).length > 0 && <Properties props={i.properties} />}
                </li>
              ))}
            </ul>
            <div className="mt-2 flex justify-between border-t border-zinc-200 pt-2 text-sm font-medium">
              <span>{t.order.total}</span>
              <span>{money(order.total)}</span>
            </div>
          </section>
          {(order.attributes ?? []).length > 0 && (
            <section className="card p-5">
              <h2 className="mb-2 font-medium">{t.order.orderDetails}</h2>
              <Properties props={order.attributes} />
            </section>
          )}
        </div>
        {conversation && <ConversationThread conversation={conversation} messages={messages} path={`/dashboard/orders/${id}`} />}
      </div>
    </div>
  );
}

const IMAGE_URL = /^https?:\/\/\S+\.(jpe?g|png|webp|gif)(\?\S*)?$/i;

/** Personalization (Shopify line item properties) or order attributes; photo links show as thumbnails. */
function Properties({ props }: { props: { name: string; value: string }[] }) {
  return (
    <dl className="mt-1 grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-0.5 text-xs">
      {props.map((p, idx) => (
        <div key={`${p.name}-${idx}`} className="contents">
          <dt dir="auto" className="text-zinc-500">{p.name}</dt>
          <dd dir="auto" className="min-w-0 break-words">
            {IMAGE_URL.test(p.value) ? (
              <a href={p.value} target="_blank" className="inline-block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.value} alt={p.name} className="h-16 rounded border border-zinc-200 object-cover" />
              </a>
            ) : /^https?:\/\//.test(p.value) ? (
              <a href={p.value} target="_blank" className="link break-all">{p.value.length > 60 ? `${p.value.slice(0, 57)}…` : p.value}</a>
            ) : (
              p.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[90px_1fr] gap-2">
      <dt className="text-zinc-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
