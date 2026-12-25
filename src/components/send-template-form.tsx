"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { sendTemplateToConversation, type SendTemplateState } from "@/app/dashboard/conversations/actions";
import { TemplatePreview } from "@/components/template-preview";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/client";
import { headerMediaType, templateSlots, VAR_SOURCES, type VarSource, type WaTemplate } from "@/lib/templates";

export type SendMediaOption = { id: string; media_type: "image" | "video" | "document"; filename: string; url: string };
/** The customer's collected info, usable as values (text) or as the header image (photos). */
export type SendFieldOption = { id: string; label: string; value?: string; photoUrl?: string };

/** Pick an approved template, fill its variables (from the customer's data or by hand) and send it. */
export function SendTemplateForm({
  conversationId,
  path,
  templates,
  media,
  context,
  fields,
}: {
  conversationId: string;
  path: string;
  templates: WaTemplate[];
  media: SendMediaOption[];
  context: Record<VarSource, string>;
  fields: SendFieldOption[];
}) {
  const { t } = useI18n();
  const tt = t.templates;
  const [templateId, setTemplateId] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [mediaId, setMediaId] = useState("");
  const [state, action, pending] = useActionState<SendTemplateState, FormData>(async (prev, formData) => {
    const res = await sendTemplateToConversation(conversationId, path, prev, formData);
    if (res?.ok) {
      // Clear the form after a successful send.
      setTemplateId("");
      setValues({});
      setMediaId("");
    }
    return res;
  }, undefined);

  const template = templates.find((x) => x.id === templateId) ?? null;
  const slots = template ? templateSlots(template) : [];
  const needs = template ? headerMediaType(template) : null;
  const choices = media.filter((m) => m.media_type === needs);
  const photoFields = fields.filter((f) => f.photoUrl);
  const chosenPhoto = mediaId.startsWith("field:") ? photoFields.find((f) => `field:${f.id}` === mediaId) : undefined;
  const chosen = chosenPhoto ? { media_type: "image" as const, url: chosenPhoto.photoUrl!, filename: chosenPhoto.label } : media.find((m) => m.id === mediaId);
  const available = VAR_SOURCES.filter((s) => s !== "static" && context[s]);

  if (!templates.length) {
    return (
      <p className="text-sm text-zinc-500">
        {tt.noApproved} <Link href="/dashboard/templates" className="link">{tt.manage}</Link>
      </p>
    );
  }

  return (
    <form action={action} className="space-y-3">
      <select
        name="template_id"
        required
        value={templateId}
        onChange={(e) => {
          setTemplateId(e.target.value);
          setValues({});
          setMediaId("");
        }}
        className="input"
      >
        <option value="" disabled>{tt.chooseTemplate}</option>
        {templates.map((x) => (
          <option key={x.id} value={x.id}>{x.name} · {x.language}</option>
        ))}
      </select>

      {template && (
        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
          <div className="space-y-2">
            {slots.map((s) => (
              <div key={s.key} className="grid items-center gap-2 sm:grid-cols-[7rem_1fr_9rem]">
                <span className="font-mono text-xs text-zinc-600">{s.label}</span>
                <input
                  name={`val:${s.key}`}
                  required
                  dir="auto"
                  value={values[s.key] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [s.key]: e.target.value }))}
                  placeholder={s.example ?? ""}
                  className="input py-1.5"
                />
                <select
                  value=""
                  onChange={(e) => {
                    const val = e.target.value;
                    const filled = val.startsWith("field:") ? fields.find((f) => `field:${f.id}` === val)?.value : context[val as VarSource];
                    setValues((v) => ({ ...v, [s.key]: filled ?? "" }));
                  }}
                  className="input py-1.5 text-xs"
                  aria-label={tt.fillFrom}
                >
                  <option value="">{tt.fillFrom}</option>
                  {available.map((src) => (
                    <option key={src} value={src}>{tt.sources[src]}</option>
                  ))}
                  {fields.some((f) => f.value) && (
                    <optgroup label={tt.collectedInfo}>
                      {fields.filter((f) => f.value).map((f) => (
                        <option key={f.id} value={`field:${f.id}`}>{f.label}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            ))}
            {needs === "location" && <p className="text-sm text-red-600">{tt.locationUnsupported}</p>}
            {needs && needs !== "location" && (
              <div>
                <select name="media_id" required value={mediaId} onChange={(e) => setMediaId(e.target.value)} className="input">
                  <option value="" disabled>{fmt(tt.headerMedia, { type: tt.mediaTypes[needs] })}</option>
                  {choices.map((m) => (
                    <option key={m.id} value={m.id}>{m.filename}</option>
                  ))}
                  {needs === "image" && photoFields.length > 0 && (
                    <optgroup label={tt.customerPhoto}>
                      {photoFields.map((f) => (
                        <option key={f.id} value={`field:${f.id}`}>{f.label}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
                {!choices.length && !(needs === "image" && photoFields.length) && (
                  <span className="hint block">
                    {fmt(tt.noMediaOfType, { type: tt.mediaTypes[needs] })} <Link href="/dashboard/templates" className="link">{tt.manage}</Link>
                  </span>
                )}
              </div>
            )}
          </div>
          <TemplatePreview
            components={template.components}
            values={values}
            mediaUrl={chosen?.media_type === "image" ? chosen.url : null}
            mediaLabel={chosen?.filename}
          />
        </div>
      )}

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.ok && !pending && <p className="text-sm text-emerald-700">{tt.sent}</p>}
      <button type="submit" disabled={pending || !template} className="btn-primary">{pending ? t.common.sending : tt.send}</button>
    </form>
  );
}
