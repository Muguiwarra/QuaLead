import { resolveAttention, sendManualReply, toggleAi } from "@/app/dashboard/conversations/actions";
import { Ltr } from "@/components/ltr";
import { SendTemplateForm } from "@/components/send-template-form";
import { SubmitButton } from "@/components/submit-button";
import { fmt, fmtDate, type Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries/en";
import { getI18n } from "@/i18n/server";
import { isReplyWindowOpen } from "@/lib/orders";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import { contextValues, loadFieldContext, templateMediaUrl } from "@/lib/template-service";
import type { TemplateMedia, WaTemplate } from "@/lib/templates";
import type { Conversation, Lead, Message, Order, OrderItem } from "@/lib/types";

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
  const [{ t, locale }, { supabase, seller }] = await Promise.all([getI18n(), getCurrentSeller()]);
  const windowOpen = isReplyWindowOpen(conversation.last_customer_message_at);

  // Data for "Send a template": approved templates, header media, and this customer's details.
  const [{ data: templates }, { data: mediaRows }, { data: orders }, { data: leads }, { data: fieldRows }, fieldCtx] = await Promise.all([
    supabase.from("whatsapp_templates").select("*").eq("seller_id", seller.id).eq("status", "APPROVED").order("name").returns<WaTemplate[]>(),
    supabase.from("template_media").select("*").eq("seller_id", seller.id).order("created_at", { ascending: false }).returns<TemplateMedia[]>(),
    supabase.from("orders").select("*, order_items(*)").eq("conversation_id", conversation.id).order("created_at", { ascending: false }).limit(1).returns<(Order & { order_items: OrderItem[] })[]>(),
    supabase.from("leads").select("*").eq("conversation_id", conversation.id).order("created_at", { ascending: false }).limit(1).returns<Lead[]>(),
    supabase.from("collection_fields").select("id, label").eq("seller_id", seller.id).eq("active", true).order("position").returns<{ id: string; label: string }[]>(),
    // The conversation belongs to this seller (read above with their session); signing photo links needs the service role.
    loadFieldContext(createAdminClient(), conversation.id),
  ]);
  const fields = (fieldRows ?? []).map((f) => ({ id: f.id, label: f.label, value: fieldCtx.values[f.id], photoUrl: fieldCtx.photos[f.id] }));
  const order = orders?.[0] ?? null;
  const context = contextValues({ seller, conversation, order, items: order?.order_items ?? [], lead: leads?.[0] ?? null });
  const media = (mediaRows ?? []).map((m) => ({ id: m.id, media_type: m.media_type, filename: m.filename, url: templateMediaUrl(m.storage_path) }));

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

      <details open={!windowOpen} className="border-t border-zinc-200 px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium text-zinc-700">
          {t.templates.sendTitle}
          {!windowOpen && <span className="ms-2 text-xs font-normal text-zinc-500">{t.templates.sendWindowHint}</span>}
        </summary>
        <div className="pt-3">
          <SendTemplateForm conversationId={conversation.id} path={path} templates={templates ?? []} media={media} context={context} fields={fields} />
        </div>
      </details>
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
        {m.media_type && <Attachment m={m} t={t} />}
        {m.media_type ? (
          <>
            {m.media_type !== "audio" && m.body && !/^\[(Photo|Video|Sticker|Document)[^\]]*\]$/.test(m.body) && (
              <p dir="auto" className="whitespace-pre-wrap">{m.body}</p>
            )}
            {m.transcript && (
              <p dir="auto" className="mt-1 text-xs whitespace-pre-wrap text-zinc-600 italic">
                {m.media_type === "audio" ? `${t.thread.transcript}: ` : ""}
                {m.transcript}
              </p>
            )}
          </>
        ) : (
          /* dir="auto": each message follows its own script (Darija in Arabic or Latin letters, French…) */
          <p dir="auto" className="whitespace-pre-wrap">{m.body}</p>
        )}
        {m.error && <p className="mt-1 text-xs text-red-600">{fmt(t.thread.notDelivered, { error: m.error })}</p>}
        <span className="mt-1 block text-end text-[10px] text-zinc-400">
          {time}
          {!inbound && m.wa_status && ` · ${m.wa_status}`}
        </span>
      </div>
    </div>
  );
}

/** Customer attachments and AI voice notes, streamed from the private bucket via /api/media. */
function Attachment({ m, t }: { m: Message; t: Dictionary }) {
  const src = `/api/media/${m.id}`;
  const label = { audio: `🎤 ${t.thread.voiceNote}`, image: `🖼️ ${t.thread.photo}`, video: `🎬 ${t.thread.video}`, document: `📄 ${t.thread.document}`, sticker: t.thread.sticker }[m.media_type!];
  if (!m.media_path) {
    return (
      <p className="mb-1 text-xs text-zinc-400">
        {label} · {t.thread.mediaMissing}
      </p>
    );
  }
  switch (m.media_type) {
    case "image":
      return (
        <a href={src} target="_blank" className="mb-1 block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={t.thread.photo} className="max-h-60 rounded-md object-cover" />
        </a>
      );
    case "sticker":
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={src} alt={t.thread.sticker} className="mb-1 size-28 object-contain" />;
    case "audio":
      return (
        <div className="mb-1">
          <span className="mb-1 block text-[10px] font-medium text-zinc-500">{label}</span>
          <audio controls preload="none" src={src} className="h-9 w-64 max-w-full" />
        </div>
      );
    case "video":
      return <video controls preload="none" src={src} className="mb-1 max-h-72 w-72 max-w-full rounded-md bg-black" />;
    case "document":
      return (
        <a href={src} className="mb-1 flex items-center gap-2 rounded-md border border-zinc-200 bg-white/70 px-3 py-2 text-sm hover:bg-white">
          <span>📄</span>
          <span className="min-w-0 flex-1 truncate" dir="auto">{m.media_filename || t.thread.document}</span>
          <span className="shrink-0 text-xs text-zinc-500">
            {m.media_size ? `${Math.max(1, Math.round(m.media_size / 1024))} KB · ` : ""}
            {t.thread.download}
          </span>
        </a>
      );
    default:
      return null;
  }
}
