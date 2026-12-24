import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { CollectedInfo } from "@/components/collected-info";
import { ConversationThread } from "@/components/conversation-thread";
import { LeadBadge, StatusBadge } from "@/components/status-badge";
import { intlLocale } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { isUuid } from "@/lib/api-auth";
import { loadThread } from "@/lib/conversation-data";
import { formatMoney } from "@/lib/orders";
import { getCurrentSeller } from "@/lib/seller";
import type { Lead, Order } from "@/lib/types";

export default async function ConversationPage({ params }: PageProps<"/dashboard/conversations/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [{ supabase }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const [{ conversation, messages }, { data: orders }, { data: leads }] = await Promise.all([
    loadThread(supabase, id),
    supabase.from("orders").select("*").eq("conversation_id", id).order("created_at", { ascending: false }).returns<Order[]>(),
    supabase.from("leads").select("*").eq("conversation_id", id).order("created_at", { ascending: false }).returns<Lead[]>(),
  ]);
  if (!conversation) notFound();

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={8} />
      <Link href="/dashboard/conversations" className="text-sm text-zinc-500 hover:text-zinc-900">{t.inbox.back}</Link>
      <div className="grid gap-6 lg:grid-cols-[1fr_1.6fr]">
        <div className="space-y-6">
          <CollectedInfo conversation={conversation} path={`/dashboard/conversations/${id}`} />
          <section className="card p-5">
            <h2 className="mb-3 font-medium">{t.inbox.orders}</h2>
            <ul className="space-y-2 text-sm">
              {orders?.map((o) => (
                <li key={o.id}>
                  <Link href={`/dashboard/orders/${o.id}`} className="flex items-center justify-between gap-2 hover:underline">
                    <span><span className="font-mono">{o.id.slice(0, 8).toUpperCase()}</span> · {formatMoney(o.total, o.currency, intlLocale(locale))}</span>
                    <StatusBadge status={o.status} />
                  </Link>
                </li>
              ))}
              {!orders?.length && <li className="text-zinc-500">{t.common.none}</li>}
            </ul>
          </section>
          <section className="card p-5">
            <h2 className="mb-3 font-medium">{t.inbox.leads}</h2>
            <ul className="space-y-2 text-sm">
              {leads?.map((l) => (
                <li key={l.id}>
                  <Link href={`/dashboard/leads/${l.id}`} className="flex items-center justify-between gap-2 hover:underline">
                    <span dir="auto" className="truncate">{l.product_interest || t.inbox.prospect}</span>
                    <LeadBadge status={l.status} />
                  </Link>
                </li>
              ))}
              {!leads?.length && <li className="text-zinc-500">{t.common.none}</li>}
            </ul>
          </section>
        </div>
        <ConversationThread conversation={conversation} messages={messages} path={`/dashboard/conversations/${id}`} />
      </div>
    </div>
  );
}
