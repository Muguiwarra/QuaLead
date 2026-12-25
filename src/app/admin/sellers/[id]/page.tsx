import Link from "next/link";
import { notFound } from "next/navigation";
import { Ltr } from "@/components/ltr";
import { LeadBadge, StatusBadge } from "@/components/status-badge";
import { SubmitButton } from "@/components/submit-button";
import { fmt, fmtDate, intlLocale } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { daysAgoIso, rate, requireAdmin, type SellerStats } from "@/lib/admin";
import { isUuid } from "@/lib/api-auth";
import { formatMoney } from "@/lib/orders";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Lead, Order, Seller, WebhookDelivery } from "@/lib/types";
import { setSuspended } from "../../actions";

export const metadata = { title: "Admin" };

export default async function AdminSellerPage({ params }: PageProps<"/admin/sellers/[id]">) {
  await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { t, locale } = await getI18n();
  const a = t.admin;
  const db = createAdminClient();
  const { data: bindings } = await db.from("template_bindings").select("purpose, template_name").eq("seller_id", id);

  const { data: seller } = await db.from("sellers").select("*").eq("id", id).maybeSingle<Seller>();
  if (!seller) notFound();
  const since = daysAgoIso(30);

  const [{ data: user }, { data: statsRaw }, { data: orders }, { data: leads }, { data: failedHooks }, { count: products }] = await Promise.all([
    db.auth.admin.getUserById(seller.owner_id),
    db.rpc("admin_seller_stats", { since }),
    db.from("orders").select("*").eq("seller_id", id).order("created_at", { ascending: false }).limit(10).returns<Order[]>(),
    db.from("leads").select("*").eq("seller_id", id).order("created_at", { ascending: false }).limit(10).returns<Lead[]>(),
    db.from("webhook_deliveries").select("*").eq("seller_id", id).is("delivered_at", null).order("created_at", { ascending: false }).limit(5).returns<WebhookDelivery[]>(),
    db.from("products").select("id", { count: "exact", head: true }).eq("seller_id", id),
  ]);
  const st = (statsRaw as SellerStats[] | null)?.find((s) => s.seller_id === id);
  const n = (v: unknown) => Number(v ?? 0);
  const money = (v: number | null) => formatMoney(v, seller.currency, intlLocale(locale));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/admin" className="text-sm text-zinc-500 hover:text-zinc-900">{a.back}</Link>
          <h1 dir="auto" className="mt-1 text-2xl font-semibold tracking-tight">{seller.store_name}</h1>
          <p className="text-sm text-zinc-500">
            <Ltr>{user?.user?.email}</Ltr> · {fmt(a.joined, { date: fmtDate(seller.created_at, locale, "date") })}
          </p>
        </div>
        <form action={setSuspended.bind(null, seller.id, !seller.suspended)}>
          <SubmitButton className={seller.suspended ? "btn-primary" : "btn-danger"} pendingText="…">
            {seller.suspended ? a.reactivate : a.suspend}
          </SubmitButton>
        </form>
      </div>
      {seller.suspended && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{a.suspendedNotice}</p>}

      <div className="grid gap-4 md:grid-cols-3">
        <section className="card space-y-1 p-5 text-sm">
          <h2 className="mb-2 font-medium">{a.setup}</h2>
          <p>WhatsApp: {seller.wa_connected_at ? <>✅ <Ltr>{seller.wa_display_phone_number}</Ltr> ({seller.wa_verified_name})</> : `❌ ${a.notConnected}`}</p>
          <p>{a.templates}: {(bindings ?? []).map((b) => <code key={b.purpose} className="me-1">{b.template_name}</code>)}</p>
          <p>{a.apiKey}: {seller.api_key_prefix ? "✅" : "❌"}</p>
          <p>{a.statusWebhook}: {seller.status_webhook_url ? "✅" : "—"}</p>
          <p>{a.products}: {products ?? 0}</p>
          <p>{a.aiKnowledge}: {seller.store_description.length > 50 ? "✅" : a.aiKnowledgeEmpty}</p>
        </section>
        <section className="card space-y-1 p-5 text-sm">
          <h2 className="mb-2 font-medium">{a.last30}</h2>
          <p>{fmt(a.ordersLine, { total: n(st?.orders_total), awaiting: n(st?.orders_awaiting), failed: n(st?.orders_failed) })}</p>
          <p>{a.confirmRate}: {rate(n(st?.orders_confirmed), n(st?.orders_confirmed) + n(st?.orders_cancelled))}</p>
          <p>{a.confirmedRevenue}: {money(n(st?.revenue_confirmed))}</p>
          <p>{fmt(a.leadsLine, { total: n(st?.leads_total), converted: n(st?.leads_converted), rate: rate(n(st?.leads_converted), n(st?.leads_total)) })}</p>
        </section>
        <section className="card space-y-1 p-5 text-sm">
          <h2 className="mb-2 font-medium">{a.failingWebhooks}</h2>
          {failedHooks?.length ? (
            failedHooks.map((d) => (
              <p key={d.id} className="truncate text-red-600" title={d.error ?? ""}>
                {fmtDate(d.created_at, locale, "date")} <span className="font-mono">{d.event}</span>: {d.error}
              </p>
            ))
          ) : (
            <p className="text-zinc-500">{t.common.none}</p>
          )}
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-3 font-medium">{a.recentOrders}</h2>
          <ul className="divide-y divide-zinc-100 text-sm">
            {orders?.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {fmtDate(o.created_at, locale, "date")} · {o.customer_name} · {money(o.total)}
                  {o.status_reason && <span className="block text-xs text-orange-700">{o.status_reason}</span>}
                </span>
                <StatusBadge status={o.status} />
              </li>
            ))}
            {!orders?.length && <li className="text-zinc-500">{t.common.none}</li>}
          </ul>
        </section>
        <section className="card p-5">
          <h2 className="mb-3 font-medium">{a.recentLeads}</h2>
          <ul className="divide-y divide-zinc-100 text-sm">
            {leads?.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 py-2">
                <span>{fmtDate(l.created_at, locale, "date")} · {l.customer_name || <Ltr>+{l.customer_phone}</Ltr>} · {l.product_interest || "—"}</span>
                <LeadBadge status={l.status} />
              </li>
            ))}
            {!leads?.length && <li className="text-zinc-500">{t.common.none}</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
