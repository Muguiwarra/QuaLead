import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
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
import type { Order, OrderItem } from "@/lib/types";
import { resendConfirmation, setStatus } from "./actions";

export default async function OrderPage({ params }: PageProps<"/dashboard/orders/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [{ supabase }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);

  const [{ data: order }, { data: items }] = await Promise.all([
    supabase.from("orders").select("*").eq("id", id).maybeSingle<Order>(),
    supabase.from("order_items").select("*").eq("order_id", id).order("created_at").returns<OrderItem[]>(),
  ]);
  if (!order) notFound();
  const { conversation, messages } = await loadThread(supabase, order.conversation_id);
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
            {order.source === "api" ? t.order.fromShop : t.order.fromAi} · {fmtDate(order.created_at, locale, "datetime")}
            {order.external_id && <> · {t.order.shopRef} <span className="font-mono">{order.external_id}</span></>}
            {order.lead_id && <> · <Link href={`/dashboard/leads/${order.lead_id}`} className="link">{t.order.viewLead}</Link></>}
          </p>
          {order.status_reason && <p className="mt-1 text-sm text-orange-700">{order.status_reason}</p>}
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
                <li key={i.id} className="flex justify-between gap-4 py-2">
                  <span>
                    {i.quantity} × {i.product_name}
                    {!i.product_id && <span className="ms-1 text-xs text-orange-600">{t.order.notInCatalog}</span>}
                  </span>
                  <span className="text-zinc-600">{i.unit_price != null ? money(Number(i.unit_price) * i.quantity) : "—"}</span>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex justify-between border-t border-zinc-200 pt-2 text-sm font-medium">
              <span>{t.order.total}</span>
              <span>{money(order.total)}</span>
            </div>
          </section>
        </div>
        {conversation && <ConversationThread conversation={conversation} messages={messages} path={`/dashboard/orders/${id}`} />}
      </div>
    </div>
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
