import "server-only";
import { formatMoney, summarizeItems } from "@/lib/orders";
import type { createAdminClient } from "@/lib/supabase/admin";
import {
  buildSendComponents,
  headerMediaType,
  renderTemplate,
  templateSlots,
  type HeaderMediaParam,
  type TemplateBinding,
  type TemplateMedia,
  type TemplatePurpose,
  type VarSource,
  type WaTemplate,
} from "@/lib/templates";
import type { Conversation, ConversationAttribute, Lead, Order, OrderItem, Seller } from "@/lib/types";
import { ensureWaba } from "@/lib/waba";
import { listTemplates, sellerCreds, sendTemplateMessage } from "@/lib/whatsapp";

type Db = ReturnType<typeof createAdminClient>;

export const TEMPLATE_MEDIA_BUCKET = "template-media";

export function templateMediaUrl(storagePath: string) {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${TEMPLATE_MEDIA_BUCKET}/${storagePath}`;
}

export function mediaParam(m: TemplateMedia | null | undefined): HeaderMediaParam | null {
  return m ? { type: m.media_type, link: templateMediaUrl(m.storage_path), filename: m.filename } : null;
}

/** Replaces the local copy of the seller's templates with what Meta has now. */
export async function syncTemplates(db: Db, seller: Seller): Promise<WaTemplate[]> {
  await ensureWaba(db, seller);
  const remote = await listTemplates(sellerCreds(seller));
  const now = new Date().toISOString();
  const rows = remote.map((t) => ({
    seller_id: seller.id,
    meta_id: t.id,
    name: t.name,
    language: t.language,
    status: t.status,
    category: t.category ?? null,
    parameter_format: (t.parameter_format ?? "POSITIONAL").toUpperCase(),
    components: t.components ?? [],
    rejected_reason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
    synced_at: now,
  }));
  if (rows.length) {
    const { error } = await db.from("whatsapp_templates").upsert(rows, { onConflict: "seller_id,name,language" });
    if (error) throw new Error(error.message);
  }
  // Templates deleted on Meta's side.
  await db.from("whatsapp_templates").delete().eq("seller_id", seller.id).lt("synced_at", now);
  const { data } = await db.from("whatsapp_templates").select("*").eq("seller_id", seller.id).order("name").returns<WaTemplate[]>();
  return data ?? [];
}

/** The local copy of a template, refreshed from Meta when unknown or not approved yet. */
export async function getTemplate(db: Db, seller: Seller, name: string, language: string): Promise<WaTemplate | null> {
  const load = () =>
    db.from("whatsapp_templates").select("*").eq("seller_id", seller.id).eq("name", name).eq("language", language).maybeSingle<WaTemplate>();
  const { data } = await load();
  if (data?.status === "APPROVED") return data;
  await syncTemplates(db, seller).catch((e) => console.warn("[templates] sync failed", e));
  return (await load()).data;
}

/**
 * The conversation's collected info, for templates: text values by field id, and photo links WhatsApp can
 * download (a photo received on WhatsApp gets a 1-hour signed link to the private bucket).
 */
export async function loadFieldContext(db: Db, conversationId: string): Promise<{ values: Record<string, string>; photos: Record<string, string> }> {
  const { data: attrs } = await db.from("conversation_attributes").select("*").eq("conversation_id", conversationId).returns<ConversationAttribute[]>();
  const values: Record<string, string> = {};
  const photos: Record<string, string> = {};
  for (const a of attrs ?? []) {
    if (a.value) values[a.field_id] = a.value;
    if (a.image_url) photos[a.field_id] = a.image_url;
    else if (a.message_id) {
      const { data: m } = await db.from("messages").select("media_path, media_mime").eq("id", a.message_id).maybeSingle();
      if (m?.media_path && /^image\/(jpeg|png)$/.test(m.media_mime ?? "")) {
        const { data: signed } = await db.storage.from("conversation-media").createSignedUrl(m.media_path, 3600);
        if (signed?.signedUrl) photos[a.field_id] = signed.signedUrl;
      }
    }
  }
  return { values, photos };
}

export interface TemplateContext {
  seller: Seller;
  /** Info fields' values (field id → text), from loadFieldContext. */
  fieldValues?: Record<string, string>;
  conversation?: Pick<Conversation, "customer_name" | "customer_phone"> | null;
  order?: Order | null;
  items?: OrderItem[];
  lead?: Lead | null;
  productInterest?: string | null;
}

/** The value of every data source for this customer (empty when unknown). */
export function contextValues(ctx: TemplateContext): Record<VarSource, string> & Record<`field:${string}`, string> {
  const name = ctx.order?.customer_name || ctx.lead?.customer_name || ctx.conversation?.customer_name || "";
  const phone = ctx.order?.customer_phone || ctx.lead?.customer_phone || ctx.conversation?.customer_phone || "";
  return {
    customer_name: name,
    customer_first_name: name.trim().split(/\s+/)[0] ?? "",
    customer_phone: phone ? `+${phone}` : "",
    store_name: ctx.seller.store_name,
    order_ref: ctx.order ? ctx.order.shopify_order_name || ctx.order.id.slice(0, 8).toUpperCase() : "",
    order_items: ctx.items?.length ? summarizeItems(ctx.items) : "",
    order_total: ctx.order?.total != null ? formatMoney(Number(ctx.order.total), ctx.order.currency) : "",
    // Just the number ("398", "398.5"), for templates that write the currency themselves.
    order_total_amount: ctx.order?.total != null ? String(Math.round(Number(ctx.order.total) * 100) / 100) : "",
    order_address: ctx.order?.customer_address ?? "",
    product_interest: ctx.productInterest || ctx.lead?.product_interest || "",
    static: "",
    ...Object.fromEntries(Object.entries(ctx.fieldValues ?? {}).map(([id, v]) => [`field:${id}`, v])),
  };
}

export type SendResult = { ok: true; waId: string; text: string; mediaUrl: string | null } | { ok: false; error: string; text: string };

/** Sends a template with the given slot values; `text` is the rendered message for the conversation history. */
export async function sendTemplate(
  seller: Seller,
  p: { to: string; template: WaTemplate; values: Record<string, string>; media: HeaderMediaParam | null },
): Promise<SendResult> {
  const text = renderTemplate(p.template, p.values);
  if (p.template.status !== "APPROVED") return { ok: false, error: `Template "${p.template.name}" is ${p.template.status}, not approved`, text };
  const media = headerMediaType(p.template) ? p.media : null;
  const built = buildSendComponents(p.template, p.values, media);
  if ("error" in built) return { ok: false, error: built.error, text };
  try {
    const waId = await sendTemplateMessage(sellerCreds(seller), {
      to: p.to,
      name: p.template.name,
      language: p.template.language,
      components: built.components,
    });
    return { ok: true, waId, text, mediaUrl: media?.type === "image" ? media.link : null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), text };
  }
}

export const PURPOSE_LABEL: Record<TemplatePurpose, string> = {
  order_confirmation: "Order confirmation",
  lead_followup: "Lead follow-up",
};

/** Sends the template the seller chose for an automatic message, filled from the customer's data. */
export async function sendBoundTemplate(
  db: Db,
  purpose: TemplatePurpose,
  to: string,
  ctx: TemplateContext & { conversationId: string },
): Promise<SendResult & { label: string }> {
  const label = PURPOSE_LABEL[purpose];
  const { data: binding } = await db
    .from("template_bindings")
    .select("*")
    .eq("seller_id", ctx.seller.id)
    .eq("purpose", purpose)
    .maybeSingle<TemplateBinding>();
  if (!binding) return { ok: false, error: `No template chosen for "${label}" (Templates page)`, text: "", label };

  let template: WaTemplate | null;
  try {
    template = await getTemplate(db, ctx.seller, binding.template_name, binding.template_language);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), text: "", label };
  }
  if (!template) {
    return { ok: false, error: `Template "${binding.template_name}" (${binding.template_language}) doesn't exist on your WhatsApp account`, text: "", label };
  }

  const fields = await loadFieldContext(db, ctx.conversationId);
  const ctxValues = contextValues({ ...ctx, fieldValues: fields.values });
  const values: Record<string, string> = {};
  for (const slot of templateSlots(template)) {
    const m = binding.variables[slot.key];
    if (!m) return { ok: false, error: `Variable ${slot.label} of "${template.name}" isn't set up (Templates page)`, text: "", label };
    values[slot.key] =
      m.source === "static" ? (m.value ?? "") : m.source === "field" ? fields.values[m.field_id ?? ""] || "-" : ctxValues[m.source] || "-";
  }

  let media: HeaderMediaParam | null = null;
  if (binding.header_field_id) {
    const link = fields.photos[binding.header_field_id];
    if (!link) return { ok: false, error: `The customer's photo for the header isn't collected yet`, text: renderTemplate(template, values), label };
    media = { type: "image", link };
  } else if (binding.header_media_id) {
    const { data } = await db.from("template_media").select("*").eq("id", binding.header_media_id).maybeSingle<TemplateMedia>();
    media = mediaParam(data);
  }
  const res = await sendTemplate(ctx.seller, { to, template, values, media });
  return { ...res, label: `${label} (template "${template.name}")` };
}
