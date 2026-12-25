"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { fmt } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { MAX_FIELDS, MAX_HANDOFF_CHARS, parseOptions } from "@/lib/collection";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import { FIELD_TYPES, type CollectionField } from "@/lib/types";

const PATH = "/dashboard/fields";

export type FieldFormState = { error?: string } | undefined;

const schema = z
  .object({
    label: z.string().trim().min(1, "fieldLabel").max(100, "fieldLabel"),
    type: z.string().refine((v): v is CollectionField["type"] => FIELD_TYPES.includes(v as CollectionField["type"]), "invalid"),
    description: z.string().trim().max(1000),
    options: z.string().transform(parseOptions),
    required: z.boolean(),
    active: z.boolean(),
    shopify_key: z.string().trim().max(100).transform((v) => v || null),
  })
  .refine((v) => v.type !== "choice" || v.options.length > 0, { message: "fieldOptions" })
  .transform((v) => ({ ...v, options: v.type === "choice" ? v.options : [] }));

/** Revalidates every page that shows fields or progress. */
function refresh() {
  revalidatePath(PATH);
  revalidatePath("/dashboard/conversations", "layout");
  revalidatePath("/dashboard/leads", "layout");
}

export async function saveField(fieldId: string | null, _prev: FieldFormState, formData: FormData): Promise<FieldFormState> {
  const { t } = await getI18n();
  const parsed = schema.safeParse({
    label: formData.get("label") ?? "",
    type: formData.get("type") ?? "text",
    description: formData.get("description") ?? "",
    options: formData.get("options") ?? "",
    required: formData.get("required") === "on",
    active: formData.get("active") === "on",
    shopify_key: formData.get("shopify_key") ?? "",
  });
  if (!parsed.success) {
    return { error: (t.errors as Record<string, string>)[parsed.error.issues[0]?.message ?? ""] ?? t.errors.invalid };
  }

  const { supabase, seller } = await getCurrentSeller();
  if (fieldId) {
    const { error } = await supabase.from("collection_fields").update(parsed.data).eq("id", fieldId).eq("seller_id", seller.id);
    if (error) return { error: error.code === "23505" ? t.errors.fieldDuplicate : error.message };
  } else {
    const { data: existing } = await supabase
      .from("collection_fields")
      .select("position")
      .eq("seller_id", seller.id)
      .order("position", { ascending: false })
      .returns<Pick<CollectionField, "position">[]>();
    if ((existing?.length ?? 0) >= MAX_FIELDS) return { error: fmt(t.errors.fieldLimit, { max: MAX_FIELDS }) };
    const { error } = await supabase
      .from("collection_fields")
      .insert({ ...parsed.data, seller_id: seller.id, position: (existing?.[0]?.position ?? -1) + 1 });
    if (error) return { error: error.code === "23505" ? t.errors.fieldDuplicate : error.message };
  }
  refresh();
  redirect(PATH);
}

export async function deleteField(fieldId: string) {
  const { supabase, seller } = await getCurrentSeller();
  await supabase.from("collection_fields").delete().eq("id", fieldId).eq("seller_id", seller.id);
  refresh();
  redirect(PATH);
}

export async function toggleFieldActive(fieldId: string) {
  const { supabase, seller } = await getCurrentSeller();
  const { data: field } = await supabase.from("collection_fields").select("active").eq("id", fieldId).eq("seller_id", seller.id).maybeSingle();
  if (!field) return;
  await supabase.from("collection_fields").update({ active: !field.active }).eq("id", fieldId).eq("seller_id", seller.id);
  refresh();
}

/** Swaps a field with its neighbour (the order is the order the AI asks in). */
export async function moveField(fieldId: string, direction: "up" | "down") {
  const { supabase, seller } = await getCurrentSeller();
  const { data: fields } = await supabase
    .from("collection_fields")
    .select("id, position")
    .eq("seller_id", seller.id)
    .order("position")
    .order("created_at")
    .returns<Pick<CollectionField, "id" | "position">[]>();
  if (!fields) return;
  const i = fields.findIndex((f) => f.id === fieldId);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= fields.length) return;
  [fields[i], fields[j]] = [fields[j], fields[i]];
  // Renumber everything so ties from older rows can't make the swap a no-op.
  await Promise.all(
    fields.map((f, position) =>
      f.position === position ? null : supabase.from("collection_fields").update({ position }).eq("id", f.id).eq("seller_id", seller.id),
    ),
  );
  revalidatePath(PATH);
}

export type HandoffState = { error?: string; ok?: boolean } | undefined;

/** The fixed message sent when the AI hands a conversation to the team. */
export async function saveHandoffMessage(_prev: HandoffState, formData: FormData): Promise<HandoffState> {
  const [{ seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const message = String(formData.get("handoff_message") ?? "").trim();
  if (!message || message.length > MAX_HANDOFF_CHARS) return { error: fmt(t.errors.handoffMessage, { max: MAX_HANDOFF_CHARS }) };
  const attempts = Math.round(Number(formData.get("confirmation_attempts") ?? 3));
  if (!Number.isFinite(attempts) || attempts < 1 || attempts > 5) return { error: t.errors.invalid };
  // Sellers can't write their own row through RLS (it holds credentials): server code updates it.
  const { error } = await createAdminClient()
    .from("sellers")
    .update({ handoff_message: message, confirmation_attempts: attempts })
    .eq("id", seller.id);
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { ok: true };
}
