import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { ChannelBadge } from "@/components/channel-badge";
import { FilterChip } from "@/components/filter-chip";
import { Ltr } from "@/components/ltr";
import { StatusBadge } from "@/components/status-badge";
import { fmtDate, intlLocale } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { formatMoney } from "@/lib/orders";
import { getCurrentSeller } from "@/lib/seller";
import { ORDER_STATUSES, orderChannel, type Order, type OrderItem, type OrderStatus } from "@/lib/types";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.orders.title };
}

type Row = Order & { order_items: Pick<OrderItem, "product_name" | "quantity">[] };

export default async function OrdersPage({ searchParams }: PageProps<"/dashboard">) {
  const { status: statusParam, q } = await searchParams;
  const status = ORDER_STATUSES.includes(statusParam as OrderStatus) ? (statusParam as OrderStatus) : undefined;
  const search = typeof q === "string" ? q.trim() : "";
  const [{ supabase, seller }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);

  let query = supabase
    .from("orders")
    .select("*, order_items(product_name, quantity)")
    .eq("seller_id", seller.id)
    .order("created_at", { ascending: false })
    .limit(200);
  if (status) query = query.eq("status", status);
  if (search) {
    const s = search.replace(/[%,()*]/g, " ");
    query = query.or(`customer_name.ilike.%${s}%,customer_phone.ilike.%${s.replace(/\D/g, "") || s}%,external_id.ilike.%${s}%`);
  }
  const [{ data: orders }, { data: counts }] = await Promise.all([
    query.returns<Row[]>(),
    supabase.from("orders").select("status").eq("seller_id", seller.id).returns<{ status: OrderStatus }[]>(),
  ]);
  const countBy = (s: OrderStatus) => counts?.filter((c) => c.status === s).length ?? 0;

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={15} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.orders.title}</h1>
          <p className="text-sm text-zinc-500">{t.orders.subtitle}</p>
        </div>
        <form className="flex gap-2">
          {status && <input type="hidden" name="status" value={status} />}
          <input name="q" defaultValue={search} placeholder={t.orders.searchPlaceholder} className="input w-56" />
          <button className="btn">{t.common.search}</button>
        </form>
      </div>

      <div className="flex flex-wrap gap-2">
        <FilterChip href="/dashboard" active={!status} label={`${t.common.all} (${counts?.length ?? 0})`} />
        {ORDER_STATUSES.map((s) => (
          <FilterChip key={s} href={`/dashboard?status=${s}`} active={status === s} label={`${t.status.order[s]} (${countBy(s)})`} />
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-zinc-200">
          <thead className="bg-zinc-50">
            <tr>
              <th className="th">{t.orders.colDate}</th>
              <th className="th">{t.orders.colCustomer}</th>
              <th className="th">{t.orders.colItems}</th>
              <th className="th">{t.orders.colTotal}</th>
              <th className="th">{t.orders.colSource}</th>
              <th className="th">{t.orders.colStatus}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {orders?.map((o) => (
              <tr key={o.id} className="hover:bg-zinc-50">
                <td className="td whitespace-nowrap text-zinc-500">
                  <Link href={`/dashboard/orders/${o.id}`} className="block">{fmtDate(o.created_at, locale)}</Link>
                </td>
                <td className="td">
                  <Link href={`/dashboard/orders/${o.id}`} className="block">
                    <span className="font-medium">{o.customer_name}</span>
                    <Ltr className="block text-xs text-zinc-500">+{o.customer_phone}</Ltr>
                  </Link>
                </td>
                <td className="td max-w-xs text-zinc-600">{o.order_items.map((i) => `${i.quantity}× ${i.product_name}`).join(", ")}</td>
                <td className="td whitespace-nowrap">{formatMoney(o.total, o.currency, intlLocale(locale))}</td>
                <td className="td text-xs text-zinc-500">
                  <ChannelBadge channel={orderChannel(o)} />
                  {o.shopify_order_name && <span className="mt-1 block whitespace-nowrap">Shopify {o.shopify_order_name}</span>}
                </td>
                <td className="td"><StatusBadge status={o.status} /></td>
              </tr>
            ))}
            {!orders?.length && (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-sm text-zinc-500">
                  {t.orders.empty} <Link href="/dashboard/api-docs" className="link">{t.orders.emptyLink}</Link>.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
