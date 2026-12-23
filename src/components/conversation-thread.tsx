import { resolveAttention, sendManualReply, toggleAi } from "@/app/dashboard/conversations/actions";
import { Ltr } from "@/components/ltr";
import { SubmitButton } from "@/components/submit-button";
import { fmt, fmtDate, type Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries/en";
import { getI18n } from "@/i18n/server";
import { isReplyWindowOpen } from "@/lib/orders";
import type { Conversation, Message } from "@/lib/types";

/** WhatsApp thread with AI take-over and manual reply. `path` is the page to refresh after actions. */
export async function ConversationThread({
  conversation,
  messages,
  path,
}: {
  conversation: Conversation;
  messages: Message[];
  path: string;
}) {
  const { t, locale } = await getI18n();
  const windowOpen = isReplyWindowOpen(conversation.last_customer_message_at);

  return (
    <section className="card flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-5 py-3">
        <h2 className="font-medium">
          {t.thread.whatsapp} · <Ltr>+{conversation.customer_phone}</Ltr>
          {conversation.customer_name && <span className="font-normal text-zinc-500"> · {conversation.customer_name}</span>}
        </h2>
        <form action={toggleAi.bind(null, conversation.id, path)} className="flex items-center gap-2 text-sm">
          <span className={conversation.ai_paused ? "text-zinc-500" : "text-emerald-700"}>
            {conversation.ai_paused ? t.thread.aiPaused : t.thread.aiActive}
          </span>
          <SubmitButton className="btn px-2 py-1 text-xs" pendingText="…">
            {conversation.ai_paused ? t.thread.resumeAi : t.thread.takeOver}
          </SubmitButton>
        </form>
      </div>

      {conversation.needs_attention && (
        <form
          action={resolveAttention.bind(null, conversation.id, path)}
          className="flex items-center justify-between gap-3 border-b border-orange-200 bg-orange-50 px-5 py-2 text-sm text-orange-800"
        >
          <span>{fmt(t.thread.needsAttention, { reason: conversation.attention_reason ?? "" })}</span>
          <SubmitButton className="btn px-2 py-1 text-xs" pendingText="…">{t.thread.markResolved}</SubmitButton>
        </form>
      )}

      <div className="flex max-h-[65vh] min-h-64 flex-1 flex-col gap-3 overflow-y-auto bg-[#efeae2] p-4">
        {messages.map((m) => (
          <Bubble key={m.id} m={m} t={t} locale={locale} />
        ))}
        {!messages.length && <p className="text-center text-sm text-zinc-500">{t.thread.noMessages}</p>}
      </div>

      <form action={sendManualReply.bind(null, conversation.id, path)} className="flex gap-2 border-t border-zinc-200 p-3">
        <textarea
          name="body"
          rows={2}
          required
          disabled={!windowOpen}
          dir="auto"
          placeholder={windowOpen ? t.thread.replyPlaceholder : t.thread.windowClosed}
          className="input flex-1 resize-none"
        />
        <SubmitButton disabled={!windowOpen} pendingText={t.common.sending}>{t.common.send}</SubmitButton>
      </form>
    </section>
  );
}

function Bubble({ m, t, locale }: { m: Message; t: Dictionary; locale: Locale }) {
  const time = fmtDate(m.created_at, locale);
  if (m.sender === "system") {
    return (
      <div dir="auto" className="mx-auto max-w-[90%] rounded-md bg-white/70 px-3 py-1.5 text-center text-xs text-zinc-600">
        {m.body}
        {m.error && <span className="block text-red-600">{m.error}</span>}
        <span className="block text-[10px] text-zinc-400">
          {time}
          {m.wa_status && ` · ${m.wa_status}`}
        </span>
      </div>
    );
  }
  const inbound = m.direction === "inbound";
  return (
    <div className={`flex ${inbound ? "justify-start" : "justify-end"}`}>
      <div className={`max-w-[80%] rounded-lg px-3 py-2 text-sm shadow-sm ${inbound ? "bg-white" : "bg-[#d9fdd3]"}`}>
        {!inbound && (
          <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
            {m.sender === "ai" ? t.thread.aiAssistant : t.thread.store}
          </span>
        )}
        {m.media_url && (
          <a href={m.media_url} target="_blank" className="mb-1 block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.media_url} alt="" className="max-h-60 rounded-md object-cover" />
          </a>
        )}
        {/* dir="auto": each message follows its own script (Darija in Arabic or Latin letters, French…) */}
        <p dir="auto" className="whitespace-pre-wrap">{m.body}</p>
        {m.error && <p className="mt-1 text-xs text-red-600">{fmt(t.thread.notDelivered, { error: m.error })}</p>}
        <span className="mt-1 block text-end text-[10px] text-zinc-400">
          {time}
          {!inbound && m.wa_status && ` · ${m.wa_status}`}
        </span>
      </div>
    </div>
  );
}
