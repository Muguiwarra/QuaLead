"use client";

import { useActionState, useState } from "react";
import { TemplatePreview } from "@/components/template-preview";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/client";
import {
  headerMediaType,
  PURPOSE_SOURCES,
  templateSlots,
  type TemplateBinding,
  type TemplatePurpose,
  type VarMapping,
  type WaTemplate,
} from "@/lib/templates";
import { saveBinding, type ActionState } from "./actions";

export type MediaOption = { id: string; media_type: "image" | "video" | "document"; filename: string; url: string };
export type FieldOption = { id: string; label: string; type: string };

const keyOf = (t: Pick<WaTemplate, "name" | "language">) => `${t.name}::${t.language}`;

/** Template, variable sources and header media for one automatic message. */
export function BindingForm({
  purpose,
  templates,
  binding,
  media,
  fields,
}: {
  purpose: TemplatePurpose;
  templates: WaTemplate[];
  binding: TemplateBinding | null;
  media: MediaOption[];
  /** The store's info fields: text ones can fill variables, photo ones can be the header image. */
  fields: FieldOption[];
}) {
  const { t } = useI18n();
  const tt = t.templates;
  const [selected, setSelected] = useState(binding ? `${binding.template_name}::${binding.template_language}` : "");
  const [vars, setVars] = useState<Record<string, VarMapping>>(binding?.variables ?? {});
  const [mediaId, setMediaId] = useState(binding?.header_field_id ? `field:${binding.header_field_id}` : (binding?.header_media_id ?? ""));
  const textFields = fields.filter((f) => f.type !== "image");
  const photoFields = fields.filter((f) => f.type === "image");
  const [state, action, pending] = useActionState<ActionState, FormData>(saveBinding.bind(null, purpose), undefined);

  const template = templates.find((x) => keyOf(x) === selected) ?? null;
  const slots = template ? templateSlots(template) : [];
  const needs = template ? headerMediaType(template) : null;
  const mediaChoices = media.filter((m) => m.media_type === needs);
  const chosenMedia = media.find((m) => m.id === mediaId);
  const bindingMissing = binding && !templates.some((x) => keyOf(x) === `${binding.template_name}::${binding.template_language}`);

  // Preview: sample of what each source looks like.
  const preview: Record<string, string> = {};
  for (const s of slots) {
    const m = vars[s.key];
    if (m) {
      preview[s.key] =
        m.source === "static" ? m.value || "…" : m.source === "field" ? `[${fields.find((f) => f.id === m.field_id)?.label ?? "?"}]` : tt.sourceSamples[m.source];
    }
  }

  return (
    <form action={action} className="card space-y-4 p-5">
      <div>
        <h3 className="font-medium">{tt.purposes[purpose].title}</h3>
        <p className="text-sm text-zinc-500">{tt.purposes[purpose].hint}</p>
      </div>

      {bindingMissing && (
        <p className="rounded-md bg-orange-50 px-3 py-2 text-sm text-orange-800">
          {fmt(tt.bindingMissing, { name: binding!.template_name, language: binding!.template_language })}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_auto]">
        <div className="space-y-4">
          <label className="block">
            <span className="label">{tt.template}</span>
            <select name="template" value={selected} onChange={(e) => setSelected(e.target.value)} className="input" required>
              <option value="" disabled>{tt.chooseTemplate}</option>
              {templates.map((x) => (
                <option key={keyOf(x)} value={keyOf(x)}>
                  {x.name} · {x.language}
                  {x.status !== "APPROVED" ? ` (${tt.status[x.status as keyof typeof tt.status] ?? x.status})` : ""}
                </option>
              ))}
            </select>
            {template && template.status !== "APPROVED" && <span className="hint block text-amber-700">{tt.notApprovedYet}</span>}
          </label>

          {slots.length > 0 && (
            <div className="space-y-2">
              <span className="label">{tt.variables}</span>
              {slots.map((s) => {
                const m = vars[s.key] ?? { source: "" as VarMapping["source"] };
                const selectValue = m.source === "field" ? `field:${m.field_id}` : m.source;
                return (
                  <div key={s.key} className="grid items-center gap-2 sm:grid-cols-[8rem_1fr_1fr]">
                    <span className="font-mono text-xs text-zinc-600">{s.label}</span>
                    <select
                      name={`src:${s.key}`}
                      required
                      value={selectValue}
                      onChange={(e) => {
                        const val = e.target.value;
                        setVars((v) => ({
                          ...v,
                          [s.key]: val.startsWith("field:") ? { source: "field", field_id: val.slice(6) } : { source: val as VarMapping["source"], value: m.value },
                        }));
                      }}
                      className="input py-1.5"
                    >
                      <option value="" disabled>{tt.chooseSource}</option>
                      {PURPOSE_SOURCES[purpose].map((src) => (
                        <option key={src} value={src}>{tt.sources[src]}</option>
                      ))}
                      {textFields.length > 0 && (
                        <optgroup label={tt.collectedInfo}>
                          {textFields.map((f) => (
                            <option key={f.id} value={`field:${f.id}`}>{f.label}</option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    {m.source === "static" ? (
                      <input
                        name={`val:${s.key}`}
                        required
                        dir="auto"
                        maxLength={500}
                        value={m.value ?? ""}
                        onChange={(e) => setVars((v) => ({ ...v, [s.key]: { source: "static", value: e.target.value } }))}
                        placeholder={s.example ?? tt.staticPlaceholder}
                        className="input py-1.5"
                      />
                    ) : (
                      <span className="truncate text-xs text-zinc-400">{s.example ? fmt(tt.exampleShort, { example: s.example }) : ""}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {needs === "location" && <p className="text-sm text-red-600">{tt.locationUnsupported}</p>}
          {needs && needs !== "location" && (
            <label className="block">
              <span className="label">{fmt(tt.headerMedia, { type: tt.mediaTypes[needs] })}</span>
              <select name="header_media_id" required value={mediaId} onChange={(e) => setMediaId(e.target.value)} className="input">
                <option value="" disabled>{tt.chooseMedia}</option>
                {mediaChoices.length > 0 && (
                  <optgroup label={tt.mediaTitle}>
                    {mediaChoices.map((m) => (
                      <option key={m.id} value={m.id}>{m.filename}</option>
                    ))}
                  </optgroup>
                )}
                {needs === "image" && photoFields.length > 0 && (
                  <optgroup label={tt.customerPhoto}>
                    {photoFields.map((f) => (
                      <option key={f.id} value={`field:${f.id}`}>{f.label}</option>
                    ))}
                  </optgroup>
                )}
              </select>
              <span className="hint block">
                {mediaId.startsWith("field:") ? tt.customerPhotoHint : mediaChoices.length ? tt.headerMediaHint : fmt(tt.noMediaOfType, { type: tt.mediaTypes[needs] })}
              </span>
            </label>
          )}
        </div>

        {template && (
          <TemplatePreview
            components={template.components}
            values={preview}
            mediaUrl={chosenMedia?.media_type === "image" ? chosenMedia.url : null}
            mediaLabel={chosenMedia?.filename}
          />
        )}
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.ok && !pending && <p className="text-sm text-emerald-700">{t.common.saved}</p>}
      <button type="submit" disabled={pending || !template} className="btn-primary">{pending ? t.common.saving : t.common.save}</button>
    </form>
  );
}
