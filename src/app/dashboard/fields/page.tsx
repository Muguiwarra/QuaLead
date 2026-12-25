import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { fmt } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { MAX_FIELDS } from "@/lib/collection";
import { getCurrentSeller } from "@/lib/seller";
import type { CollectionField } from "@/lib/types";
import { deleteField, moveField, toggleFieldActive } from "./actions";
import { FieldForm } from "./field-form";
import { HandoffForm } from "./handoff-form";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.fields.title };
}

export default async function FieldsPage({ searchParams }: PageProps<"/dashboard/fields">) {
  const { new: isNew, edit } = await searchParams;
  const [{ supabase, seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const { data } = await supabase
    .from("collection_fields")
    .select("*")
    .eq("seller_id", seller.id)
    .order("position")
    .order("created_at")
    .returns<CollectionField[]>();
  const fields = data ?? [];
  // Property names seen on recent orders, suggested when mapping a field to Shopify.
  const { data: recentItems } = await supabase
    .from("order_items")
    .select("properties, orders!inner(seller_id)")
    .eq("orders.seller_id", seller.id)
    .order("created_at", { ascending: false })
    .limit(100)
    .returns<{ properties: { name: string }[] }[]>();
  const propertyNames = [...new Set((recentItems ?? []).flatMap((i) => (i.properties ?? []).map((p) => p.name)))].slice(0, 50);
  const editing = typeof edit === "string" ? fields.find((f) => f.id === edit) : undefined;
  const required = fields.filter((f) => f.active && f.required);
  const requiredCount = required.length;
  // Phone fields fill themselves from WhatsApp: with nothing else required, every chat is hot at once.
  const onlyAutomatic = requiredCount > 0 && required.every((f) => f.type === "phone");

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.fields.title}</h1>
          <p className="max-w-2xl text-sm text-zinc-500">{t.fields.subtitle}</p>
        </div>
        {!isNew && !editing && fields.length < MAX_FIELDS && (
          <Link href="/dashboard/fields?new=1" className="btn-primary">{t.fields.add}</Link>
        )}
      </div>

      {isNew && <FieldForm propertyNames={propertyNames} />}
      {editing && <FieldForm key={editing.id} field={editing} propertyNames={propertyNames} />}

      <p className="text-sm text-zinc-600">
        {requiredCount ? fmt(t.fields.hotRule, { count: requiredCount }) : t.fields.hotRuleNone}
      </p>
      {onlyAutomatic && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{t.fields.onlyPhoneWarning}</p>}

      <div className="card divide-y divide-zinc-100">
        {fields.map((f, i) => (
          <div key={f.id} className={`flex flex-wrap items-center gap-3 p-4 ${f.active ? "" : "bg-zinc-50"}`}>
            <div className="flex flex-col">
              <form action={moveField.bind(null, f.id, "up")}>
                <SubmitButton className="px-1 text-xs text-zinc-400 hover:text-zinc-900 disabled:opacity-30" disabled={i === 0} pendingText="…" aria-label={t.fields.moveUp}>▲</SubmitButton>
              </form>
              <form action={moveField.bind(null, f.id, "down")}>
                <SubmitButton className="px-1 text-xs text-zinc-400 hover:text-zinc-900 disabled:opacity-30" disabled={i === fields.length - 1} pendingText="…" aria-label={t.fields.moveDown}>▼</SubmitButton>
              </form>
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <span dir="auto" className={f.active ? "" : "text-zinc-400"}>{f.label}</span>
                <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs font-normal text-zinc-600">{t.fields.types[f.type]}</span>
                <span className={`rounded px-1.5 py-0.5 text-xs font-normal ${f.required ? "bg-sky-50 text-sky-800" : "bg-zinc-100 text-zinc-500"}`}>
                  {f.required ? t.fields.requiredBadge : t.common.optional}
                </span>
                {!f.active && <span className="rounded bg-zinc-200 px-1.5 py-0.5 text-xs font-normal text-zinc-600">{t.fields.inactive}</span>}
              </p>
              {f.type === "choice" && <p dir="auto" className="mt-0.5 text-xs text-zinc-500">{f.options.join(" · ")}</p>}
              {f.shopify_key && <p dir="auto" className="mt-0.5 text-xs text-sky-700">Shopify: <span className="font-mono">{f.shopify_key}</span></p>}
              {f.description && <p dir="auto" className="mt-0.5 line-clamp-2 text-sm text-zinc-500">{f.description}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <form action={toggleFieldActive.bind(null, f.id)}>
                <SubmitButton className="btn px-2 py-1 text-xs" pendingText="…">{f.active ? t.fields.deactivate : t.fields.activate}</SubmitButton>
              </form>
              <Link href={`/dashboard/fields?edit=${f.id}`} className="btn px-2 py-1 text-xs">{t.fields.edit}</Link>
              <details className="relative">
                <summary className="btn-danger cursor-pointer list-none px-2 py-1 text-xs">{t.common.delete}</summary>
                <div className="absolute end-0 z-10 mt-1 w-64 rounded-md border border-zinc-200 bg-white p-3 text-xs shadow-lg">
                  <p className="mb-2 text-zinc-600">{t.fields.deleteWarning}</p>
                  <form action={deleteField.bind(null, f.id)}>
                    <SubmitButton className="btn-danger w-full px-2 py-1 text-xs" pendingText={t.common.deleting}>{t.fields.deleteConfirm}</SubmitButton>
                  </form>
                </div>
              </details>
            </div>
          </div>
        ))}
        {!fields.length && (
          <div className="p-8 text-center text-sm text-zinc-500">
            <p>{t.fields.empty}</p>
            <p className="mt-1 text-xs">{t.fields.emptyExamples}</p>
          </div>
        )}
      </div>

      <HandoffForm message={seller.handoff_message} attempts={seller.confirmation_attempts ?? 3} />
    </div>
  );
}
