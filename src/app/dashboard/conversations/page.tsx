import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { HotBadge, InfoProgress } from "@/components/collected-info";
import { FilterChip } from "@/components/filter-chip";
import { Ltr } from "@/components/ltr";
import { AttentionBadge } from "@/components/status-badge";
import { fmtDate } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { getCurrentSeller } from "@/lib/seller";
import type { Conversation } from "@/lib/types";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.inbox.title };
}

export default async function InboxPage({ searchParams }: PageProps<"/dashboard/conversations">) {
  const { filter } = await searchParams;
  const attention = filter === "attention";
  const hot = filter === "hot";
  const [{ supabase, seller }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);

  let query = supabase
    .from("conversations")
    .select("*")
    .eq("seller_id", seller.id)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(200);
  if (attention) query = query.eq("needs_attention", true);
  if (hot) query = query.eq("is_hot", true);
  const { data: conversations } = await query.returns<Conversation[]>();

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={10} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.inbox.title}</h1>
        <p className="text-sm text-zinc-500">{t.inbox.subtitle}</p>
      </div>
      <div className="flex gap-2">
        <FilterChip href="/dashboard/conversations" active={!attention && !hot} label={t.common.all} />
        <FilterChip href="/dashboard/conversations?filter=hot" active={hot} label={`🔥 ${t.inbox.hot}`} />
        <FilterChip href="/dashboard/conversations?filter=attention" active={attention} label={t.inbox.needsAttention} />
      </div>
      <div className="card divide-y divide-zinc-100">
        {conversations?.map((c) => (
          <Link key={c.id} href={`/dashboard/conversations/${c.id}`} className="flex items-center justify-between gap-4 p-4 hover:bg-zinc-50">
            <div className="min-w-0">
              <p className="font-medium">
                {c.customer_name || <Ltr>+{c.customer_phone}</Ltr>}
                {c.customer_name && <Ltr className="ms-2 text-xs font-normal text-zinc-500">+{c.customer_phone}</Ltr>}
              </p>
              {c.needs_attention && <p dir="auto" className="truncate text-xs text-orange-700">{c.attention_reason}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-2 text-xs text-zinc-500">
              <InfoProgress collected={c.info_collected} required={c.info_required} hot={c.is_hot} />
              {c.is_hot && <HotBadge label={t.inbox.hot} />}
              {c.needs_attention && <AttentionBadge />}
              {c.ai_paused && <span>{t.inbox.aiPaused}</span>}
              {c.last_message_at && fmtDate(c.last_message_at, locale)}
            </div>
          </Link>
        ))}
        {!conversations?.length && <p className="p-8 text-center text-sm text-zinc-500">{t.inbox.empty}</p>}
      </div>
    </div>
  );
}
