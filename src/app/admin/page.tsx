import Link from "next/link";
import { Ltr } from "@/components/ltr";
import { fmt, fmtDate } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { daysAgoIso, rate, requireAdmin, type SellerStats } from "@/lib/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Seller } from "@/lib/types";

export const metadata = { title: "Admin" };

const PERIODS = { "7": 7, "30": 30, "90": 90 } as const;

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  await requireAdmin();
  const { t, locale } = await getI18n();
  const a = t.admin;
  const { days: daysParam } = await searchParams;
  const days = PERIODS[(daysParam as keyof typeof PERIODS) ?? "30"] ?? 30;
  const since = daysAgoIso(days);

  const db = createAdminClient();
  const [{ data: sellers }, { data: statsRaw }, { data: users }] = await Promise.all([
    db
      .from("sellers")
      .select("id, owner_id, store_name, currency, wa_connected_at, wa_display_phone_number, suspended, created_at, api_key_prefix, status_webhook_url")
      .order("created_at", { ascending: false })
      .returns<Seller[]>(),
    db.rpc("admin_seller_stats", { since }),
    db.auth.admin.listUsers({ perPage: 1000 }),
  ]);
  const stats = statsRaw as SellerStats[] | null;
  const statsBy = new Map((stats ?? []).map((s) => [s.seller_id, s]));
  const emailBy = new Map(users?.users.map((u) => [u.id, u.email]) ?? []);

  const sum = (k: keyof SellerStats) => (stats ?? []).reduce((acc, s) => acc + Number(s[k] ?? 0), 0);
  const decided = sum("orders_confirmed") + sum("orders_cancelled");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{a.title}</h1>
          <p className="text-sm text-zinc-500">{fmt(a.lastDays, { days })}</p>
        </div>
        <div className="flex gap-1">
          {Object.keys(PERIODS).map((d) => (
            <Link key={d} href={`/admin?days=${d}`} className={`rounded-md px-3 py-1.5 text-sm ${String(days) === d ? "bg-zinc-900 text-white" : "bg-white text-zinc-600 ring-1 ring-zinc-200"}`}>
              {d}d
            </Link>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <Stat label={a.sellers} value={String(sellers?.length ?? 0)} sub={fmt(a.withWhatsapp, { count: sellers?.filter((s) => s.wa_connected_at).length ?? 0 })} />
        <Stat label={a.orders} value={String(sum("orders_total"))} sub={fmt(a.awaiting, { count: sum("orders_awaiting") })} />
        <Stat label={a.confirmRate} value={rate(sum("orders_confirmed"), decided)} sub={fmt(a.confirmedCancelled, { confirmed: sum("orders_confirmed"), cancelled: sum("orders_cancelled") })} />
        <Stat label={a.leads} value={String(sum("leads_total"))} sub={fmt(a.converted, { rate: rate(sum("leads_converted"), sum("leads_total")) })} />
        <Stat label={a.failedDeliveries} value={String(sum("orders_failed"))} sub={a.failedHint} />
      </div>

      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-zinc-200">
          <thead className="bg-zinc-50">
            <tr>
              <th className="th">{a.colStore}</th>
              <th className="th">{a.colWhatsapp}</th>
              <th className="th">{a.colOrders}</th>
              <th className="th">{a.colConfirmRate}</th>
              <th className="th">{a.colLeads}</th>
              <th className="th">{a.colLastOrder}</th>
              <th className="th">{a.colStatus}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {sellers?.map((s) => {
              const st = statsBy.get(s.id);
              return (
                <tr key={s.id} className="hover:bg-zinc-50">
                  <td className="td">
                    <Link href={`/admin/sellers/${s.id}`} className="block">
                      <span dir="auto" className="font-medium">{s.store_name}</span>
                      <Ltr className="block text-xs text-zinc-500">{emailBy.get(s.owner_id)}</Ltr>
                    </Link>
                  </td>
                  <td className="td text-xs">
                    {s.wa_connected_at ? <Ltr className="text-emerald-700">{s.wa_display_phone_number}</Ltr> : <span className="text-zinc-400">{a.notConnected}</span>}
                  </td>
                  <td className="td">{st?.orders_total ?? 0}</td>
                  <td className="td">{rate(Number(st?.orders_confirmed ?? 0), Number(st?.orders_confirmed ?? 0) + Number(st?.orders_cancelled ?? 0))}</td>
                  <td className="td"><Ltr>{st?.leads_total ?? 0} → {st?.leads_converted ?? 0}</Ltr></td>
                  <td className="td text-xs text-zinc-500">{st?.last_order_at ? fmtDate(st.last_order_at, locale, "date") : "—"}</td>
                  <td className="td">
                    {s.suspended ? (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700">{a.suspended}</span>
                    ) : (
                      <span className="text-xs text-emerald-700">{a.active}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
      {sub && <p className="text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}
