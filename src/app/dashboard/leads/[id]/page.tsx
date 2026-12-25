import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { ChannelBadge } from "@/components/channel-badge";
import { CollectedInfo } from "@/components/collected-info";
import { ConversationThread } from "@/components/conversation-thread";
import { Ltr } from "@/components/ltr";
import { LeadBadge } from "@/components/status-badge";
import { SubmitButton } from "@/components/submit-button";
import { fmtDate } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { isUuid } from "@/lib/api-auth";
import { loadThread } from "@/lib/conversation-data";
import { getCurrentSeller } from "@/lib/seller";
import { leadChannel, type Lead } from "@/lib/types";
import { resendLeadIntro, setLeadStatus } from "../actions";

export default async function LeadPage({ params }: PageProps<"/dashboard/leads/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [{ supabase }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const { data: lead } = await supabase.from("leads").select("*").eq("id", id).maybeSingle<Lead>();
  if (!lead) notFound();
  const { conversation, messages } = await loadThread(supabase, lead.conversation_id);
  const ref = lead.ad_referral;

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={8} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/dashboard/leads" className="text-sm text-zinc-500 hover:text-zinc-900">{t.lead.back}</Link>
          <h1 className="mt-1 flex items-center gap-3 text-2xl font-semibold tracking-tight">
            {lead.customer_name || <Ltr>+{lead.customer_phone}</Ltr>} <LeadBadge status={lead.status} />
          </h1>
          <p className="text-sm text-zinc-500">
            <ChannelBadge channel={leadChannel(lead)} /> {t.status.source[lead.source]} · {fmtDate(lead.created_at, locale, "datetime")}
            {lead.external_id && <> · {t.lead.ref} <span className="font-mono">{lead.external_id}</span></>}
          </p>
          {lead.status_reason && <p className="mt-1 text-sm text-orange-700">{lead.status_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {lead.order_id && <Link href={`/dashboard/orders/${lead.order_id}`} className="btn-primary">{t.lead.viewOrder}</Link>}
          {lead.source === "api" && lead.status !== "converted" && (
            <form action={resendLeadIntro.bind(null, lead.id)}>
              <SubmitButton className="btn" pendingText={t.common.sending}>{t.lead.resendIntro}</SubmitButton>
            </form>
          )}
          {lead.status !== "lost" && lead.status !== "converted" && (
            <form action={setLeadStatus.bind(null, lead.id, "lost")}>
              <SubmitButton className="btn-danger" pendingText="…">{t.lead.markLost}</SubmitButton>
            </form>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="h-fit space-y-6">
          <section className="card space-y-3 p-5 text-sm">
            <h2 className="font-medium">{t.lead.prospect}</h2>
            <Info label={t.lead.phone}>
              <a href={`https://wa.me/${lead.customer_phone}`} target="_blank" className="link"><Ltr>+{lead.customer_phone}</Ltr></a>
            </Info>
            <Info label={t.lead.interest}><span dir="auto">{lead.product_interest || "—"}</span></Info>
            <Info label={t.lead.aiNotes}><span dir="auto" className="whitespace-pre-line">{lead.notes || "—"}</span></Info>
            {ref && (
              <Info label={t.lead.ad}>
                {ref.headline && <b dir="auto" className="block">{ref.headline}</b>}
                {ref.body && <span dir="auto" className="block text-zinc-600">{ref.body}</span>}
                {ref.source_url && <a href={ref.source_url} target="_blank" className="link text-xs">{t.lead.openAd}</a>}
              </Info>
            )}
            {lead.extra && Object.keys(lead.extra).length > 0 && (
              <Info label={t.lead.extra}>
                <pre className="overflow-x-auto rounded bg-zinc-50 p-2 text-xs">{JSON.stringify(lead.extra, null, 2)}</pre>
              </Info>
            )}
          </section>
          {conversation && <CollectedInfo conversation={conversation} path={`/dashboard/leads/${id}`} />}
        </div>
        {conversation && <ConversationThread conversation={conversation} messages={messages} path={`/dashboard/leads/${id}`} />}
      </div>
    </div>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-2">
      <span className="text-zinc-500">{label}</span>
      <div>{children}</div>
    </div>
  );
}
