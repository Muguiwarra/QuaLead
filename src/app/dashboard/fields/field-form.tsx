"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { useI18n } from "@/i18n/client";
import { FIELD_TYPES, type CollectionField, type FieldType } from "@/lib/types";
import { saveField, type FieldFormState } from "./actions";

/** Create (no `field`) or edit an info field. */
export function FieldForm({ field, propertyNames = [] }: { field?: CollectionField; propertyNames?: string[] }) {
  const { t } = useI18n();
  const [type, setType] = useState<FieldType>(field?.type ?? "text");
  const [state, action, pending] = useActionState<FieldFormState, FormData>(saveField.bind(null, field?.id ?? null), undefined);

  return (
    <form action={action} className="card space-y-4 p-5">
      <h2 className="font-medium">{field ? t.fields.editTitle : t.fields.newTitle}</h2>
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <label>
          <span className="label">{t.fields.label}</span>
          <input name="label" required maxLength={100} dir="auto" defaultValue={field?.label} className="input" placeholder={t.fields.labelPlaceholder} />
          <span className="hint">{t.fields.labelHint}</span>
        </label>
        <label>
          <span className="label">{t.fields.type}</span>
          <select name="type" value={type} onChange={(e) => setType(e.target.value as FieldType)} className="input">
            {FIELD_TYPES.map((ft) => (
              <option key={ft} value={ft}>{t.fields.types[ft]}</option>
            ))}
          </select>
          <span className="hint">{t.fields.typeHints[type]}</span>
        </label>
      </div>

      {type === "choice" && (
        <label className="block">
          <span className="label">{t.fields.options}</span>
          <textarea name="options" rows={4} dir="auto" required defaultValue={field?.options.join("\n")} className="input" placeholder={t.fields.optionsPlaceholder} />
          <span className="hint">{t.fields.optionsHint}</span>
        </label>
      )}

      <label className="block">
        <span className="label">{t.fields.description} <span className="font-normal text-zinc-400">({t.common.optional})</span></span>
        <textarea name="description" rows={2} maxLength={1000} dir="auto" defaultValue={field?.description} className="input" placeholder={t.fields.descriptionPlaceholder} />
        <span className="hint">{t.fields.descriptionHint}</span>
      </label>

      <label className="block">
        <span className="label">{t.fields.shopifyKey} <span className="font-normal text-zinc-400">({t.common.optional})</span></span>
        <input name="shopify_key" maxLength={100} dir="auto" list="shopify-keys" defaultValue={field?.shopify_key ?? ""} className="input" placeholder={t.fields.shopifyKeyPlaceholder} />
        <datalist id="shopify-keys">
          {["$customer_name", "$phone", "$city", "$address", "$items", ...propertyNames].map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
        <span className="hint">{t.fields.shopifyKeyHint}</span>
      </label>

      <div className="flex flex-wrap gap-6">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="required" defaultChecked={field?.required ?? true} className="mt-0.5 size-4" />
          <span>
            {t.fields.required}
            <span className="hint block">{t.fields.requiredHint}</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={field?.active ?? true} className="mt-0.5 size-4" />
          <span>
            {t.fields.active}
            <span className="hint block">{t.fields.activeHint}</span>
          </span>
        </label>
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">{pending ? t.common.saving : field ? t.fields.saveChanges : t.fields.add}</button>
        <Link href="/dashboard/fields" className="btn">{t.common.cancel}</Link>
      </div>
    </form>
  );
}
