import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { ChannelBadge } from "@/components/channel-badge";
import { FilterChip } from "@/components/filter-chip";
import { Ltr } from "@/components/ltr";
import { LeadBadge } from "@/components/status-badge";
import { fmt, fmtDate } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { getCurrentSeller } from "@/lib/seller";
import { LEAD_STATUSES, leadChannel, type Lead, type LeadStatus } from "@/lib/types";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.leads.title };
}

export default async function LeadsPage({ searchParams }: PageProps<"/dashboard/leads">) {
  const { status: statusParam } = await searchParams;
  const status = LEAD_STATUSES.includes(statusParam as LeadStatus) ? (statusParam as LeadStatus) : undefined;
  const [{ supabase, seller }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);

  let query = supabase.from("leads").select("*").eq("seller_id", seller.id).order("created_at", { ascending: false }).limit(200);
  if (status) query = query.eq("status", status);
  const [{ data: leads }, { data: counts }] = await Promise.all([
    query.returns<Lead[]>(),
    supabase.from("leads").select("status").eq("seller_id", seller.id).returns<{ status: LeadStatus }[]>(),
  ]);
  const total = counts?.length ?? 0;
  const converted = counts?.filter((c) => c.status === "converted").length ?? 0;

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={15} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.leads.title}</h1>
        <p className="text-sm text-zinc-500">
          {t.leads.subtitle}{" "}
          {total > 0 && fmt(t.leads.conversion, { rate: `${Math.round((converted / total) * 100)}%`, converted, total })}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <FilterChip href="/dashboard/leads" active={!status} label={`${t.common.all} (${total})`} />
        {LEAD_STATUSES.map((s) => (
          <FilterChip
            key={s}
            href={`/dashboard/leads?status=${s}`}
            active={status === s}
            label={`${t.status.lead[s]} (${counts?.filter((c) => c.status === s).length ?? 0})`}
          />
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-zinc-200">
          <thead className="bg-zinc-50">
            <tr>
              <th className="th">{t.leads.colDate}</th>
              <th className="th">{t.leads.colProspect}</th>
              <th className="th">{t.leads.colInterest}</th>
              <th className="th">{t.leads.colSource}</th>
              <th className="th">{t.leads.colStatus}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {leads?.map((l) => (
              <tr key={l.id} className="hover:bg-zinc-50">
                <td className="td whitespace-nowrap text-zinc-500">
                  <Link href={`/dashboard/leads/${l.id}`} className="block">{fmtDate(l.created_at, locale)}</Link>
                </td>
                <td className="td">
                  <Link href={`/dashboard/leads/${l.id}`} className="block">
                    <span className="font-medium">{l.customer_name || t.common.unknown}</span>
                    <Ltr className="block text-xs text-zinc-500">+{l.customer_phone}</Ltr>
                  </Link>
                </td>
                <td dir="auto" className="td max-w-xs text-zinc-600">{l.product_interest || "—"}</td>
                <td className="td text-xs text-zinc-500">
                  <ChannelBadge channel={leadChannel(l)} />
                  <span className="mt-1 block">{t.status.source[l.source]}</span>
                </td>
                <td className="td"><LeadBadge status={l.status} /></td>
              </tr>
            ))}
            {!leads?.length && (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-sm text-zinc-500">
                  {t.leads.empty} <Link href="/dashboard/api-docs#leads" className="link font-mono">POST /api/v1/leads</Link> {t.leads.emptyOr}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
