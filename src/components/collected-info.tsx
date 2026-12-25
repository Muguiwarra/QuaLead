import Link from "next/link";
import { clearAttribute, setAttribute } from "@/app/dashboard/conversations/actions";
import { Ltr } from "@/components/ltr";
import { SubmitButton } from "@/components/submit-button";
import { fmt, fmtDate, type Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries/en";
import { getI18n } from "@/i18n/server";
import { getCurrentSeller } from "@/lib/seller";
import type { CollectionField, Conversation, ConversationAttribute } from "@/lib/types";

/** Progress bar + ratio, shared by the inbox list and the conversation panel. */
export function InfoProgress({ collected, required, hot, className = "" }: { collected: number; required: number; hot: boolean; className?: string }) {
  if (!required) return null;
  const pct = Math.min(100, Math.round((collected / required) * 100));
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`} title={`${collected}/${required}`}>
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-zinc-200">
        <span className={`block h-full rounded-full ${hot ? "bg-orange-500" : "bg-sky-500"}`} style={{ width: `${pct}%` }} />
      </span>
      <span className="text-xs tabular-nums text-zinc-600">
        {collected}/{required}
      </span>
    </span>
  );
}

export function HotBadge({ label }: { label: string }) {
  return <span className="inline-flex whitespace-nowrap rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-800">🔥 {label}</span>;
}

/** The information the AI collected in this conversation, editable by the seller. */
export async function CollectedInfo({ conversation, path }: { conversation: Conversation; path: string }) {
  const [{ supabase }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const [{ data: fields }, { data: attributes }] = await Promise.all([
    supabase
      .from("collection_fields")
      .select("*")
      .eq("seller_id", conversation.seller_id)
      .eq("active", true)
      .order("position")
      .order("created_at")
      .returns<CollectionField[]>(),
    supabase.from("conversation_attributes").select("*").eq("conversation_id", conversation.id).returns<ConversationAttribute[]>(),
  ]);
  const byField = new Map((attributes ?? []).map((a) => [a.field_id, a]));

  return (
    <section className="card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">{t.collected.title}</h2>
        <div className="flex items-center gap-2">
          {conversation.is_hot && <HotBadge label={t.collected.hot} />}
          <InfoProgress collected={conversation.info_collected} required={conversation.info_required} hot={conversation.is_hot} />
        </div>
      </div>
      {conversation.is_hot && conversation.hot_at && (
        <p className="mb-3 rounded-md bg-orange-50 px-3 py-2 text-xs text-orange-800">
          {fmt(t.collected.hotSince, { time: fmtDate(conversation.hot_at, locale) })}
        </p>
      )}

      {!fields?.length ? (
        <p className="text-sm text-zinc-500">
          {t.collected.noFields}{" "}
          <Link href="/dashboard/fields" className="link">{t.collected.setUp}</Link>
        </p>
      ) : (
        <ul className="space-y-3 text-sm">
          {fields.map((f) => (
            <FieldRow key={f.id} field={f} attr={byField.get(f.id)} conversation={conversation} path={path} t={t} locale={locale} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FieldRow({
  field,
  attr,
  conversation,
  path,
  t,
  locale,
}: {
  field: CollectionField;
  attr: ConversationAttribute | undefined;
  conversation: Conversation;
  path: string;
  t: Dictionary;
  locale: Locale;
}) {
  return (
    <li className="border-b border-zinc-100 pb-3 last:border-0 last:pb-0">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-zinc-500">
          <span dir="auto">{field.label}</span>
          {!field.required && <span className="ms-1 font-normal text-zinc-400">({t.common.optional})</span>}
        </span>
        {attr && (
          <span className="text-[10px] text-zinc-400" title={fmtDate(attr.updated_at, locale, "datetime")}>
            {attr.source === "ai" ? t.collected.byAi : attr.source === "shopify" ? t.collected.fromShopify : t.collected.bySeller}
          </span>
        )}
      </div>

      {attr ? (
        field.type === "image" ? (
          (attr.image_url || attr.message_id) && (
            <a href={attr.image_url ?? `/api/media/${attr.message_id}`} target="_blank" className="mt-1 block w-fit">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={attr.image_url ?? `/api/media/${attr.message_id}`} alt={field.label} className="max-h-40 rounded-md border border-zinc-200 object-cover" />
              {attr.value && <span dir="auto" className="mt-1 block text-xs text-zinc-500 italic">{attr.value}</span>}
            </a>
          )
        ) : (
          <p dir="auto" className="mt-0.5 whitespace-pre-wrap">
            {field.type === "date" && attr.value ? fmtDate(attr.value, locale, "date") : field.type === "phone" ? <Ltr>+{attr.value}</Ltr> : attr.value}
          </p>
        )
      ) : field.type === "phone" ? (
        <p className="mt-0.5">
          <Ltr>+{conversation.customer_phone}</Ltr> <span className="text-xs text-zinc-400">· {t.collected.fromWhatsapp}</span>
        </p>
      ) : (
        <p className="mt-0.5 text-amber-700">{field.type === "image" ? t.collected.missingPhoto : t.collected.missing}</p>
      )}

      <div className="mt-1 flex gap-3 text-xs">
        {field.type !== "image" && (
          <details className="group">
            <summary className="cursor-pointer list-none text-zinc-500 hover:text-zinc-900">{attr || field.type === "phone" ? t.collected.edit : t.collected.fill}</summary>
            <form action={setAttribute.bind(null, conversation.id, field.id, path)} className="mt-2 flex gap-2">
              <ValueInput field={field} value={attr?.value ?? ""} t={t} />
              <SubmitButton className="btn px-2 py-1 text-xs" pendingText="…">{t.common.save}</SubmitButton>
            </form>
          </details>
        )}
        {attr && (
          <form action={clearAttribute.bind(null, conversation.id, field.id, path)}>
            <SubmitButton className="text-zinc-500 hover:text-red-700" pendingText="…">{t.collected.clear}</SubmitButton>
          </form>
        )}
      </div>
    </li>
  );
}

function ValueInput({ field, value, t }: { field: CollectionField; value: string; t: Dictionary }) {
  const cls = "input flex-1 py-1 text-sm";
  switch (field.type) {
    case "number":
      return <input name="value" type="number" step="any" required defaultValue={value} className={cls} />;
    case "phone":
      return <input name="value" type="tel" required defaultValue={value} className={`${cls} font-mono`} placeholder="+212…" />;
    case "date":
      return <input name="value" type="date" required defaultValue={value} className={cls} />;
    case "choice":
      return (
        <select name="value" required defaultValue={value} className={cls}>
          <option value="" disabled>{t.collected.choose}</option>
          {field.options.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      );
    default:
      return <input name="value" required maxLength={2000} dir="auto" defaultValue={value} className={cls} />;
  }
}
