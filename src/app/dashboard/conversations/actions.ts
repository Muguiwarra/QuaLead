"use server";

import { revalidatePath } from "next/cache";
import { runInBackground } from "@/lib/background";
import { normalizeValue } from "@/lib/collection";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadFieldContext, mediaParam, sendTemplate } from "@/lib/template-service";
import { templateSlots, type HeaderMediaParam, type TemplateMedia, type WaTemplate } from "@/lib/templates";
import type { CollectionField, Conversation } from "@/lib/types";
import { sellerCreds, sendTextMessage } from "@/lib/whatsapp";

async function ownConversation(conversationId: string) {
  const { supabase, seller } = await getCurrentSeller();
  const { data } = await supabase.from("conversations").select("*").eq("id", conversationId).single<Conversation>();
  if (!data || data.seller_id !== seller.id) throw new Error("Conversation not found");
  return { seller, conversation: data };
}

export async function toggleAi(conversationId: string, revalidate: string) {
  const { conversation } = await ownConversation(conversationId);
  await createAdminClient()
    .from("conversations")
    .update({ ai_paused: !conversation.ai_paused, ...(conversation.ai_paused ? { needs_attention: false, attention_reason: null } : {}) })
    .eq("id", conversation.id);
  revalidatePath(revalidate);
}

export async function resolveAttention(conversationId: string, revalidate: string) {
  const { conversation } = await ownConversation(conversationId);
  await createAdminClient()
    .from("conversations")
    .update({ needs_attention: false, attention_reason: null })
    .eq("id", conversation.id);
  revalidatePath(revalidate);
}

export async function sendManualReply(conversationId: string, revalidate: string, formData: FormData) {
  const { seller, conversation } = await ownConversation(conversationId);
  const body = String(formData.get("body") ?? "").trim().slice(0, 4096);
  if (!body) return;

  const db = createAdminClient();
  const row = { conversation_id: conversation.id, seller_id: seller.id, direction: "outbound", sender: "seller", body };
  try {
    const waId = await sendTextMessage(sellerCreds(seller), conversation.customer_phone, body);
    await db.from("messages").insert({ ...row, wa_message_id: waId, wa_status: "sent" });
  } catch (e) {
    await db.from("messages").insert({ ...row, wa_status: "failed", error: e instanceof Error ? e.message : String(e) });
  }
  await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", conversation.id);
  revalidatePath(revalidate);
}

async function ownField(sellerId: string, fieldId: string) {
  const { supabase } = await getCurrentSeller();
  const { data } = await supabase.from("collection_fields").select("*").eq("id", fieldId).maybeSingle<CollectionField>();
  if (!data || data.seller_id !== sellerId) throw new Error("Field not found");
  return data;
}

/** The seller fills in or corrects a collected value (photos can only be cleared). */
export async function setAttribute(conversationId: string, fieldId: string, revalidate: string, formData: FormData) {
  const { seller, conversation } = await ownConversation(conversationId);
  const field = await ownField(seller.id, fieldId);
  if (field.type === "image") return;
  const parsed = normalizeValue(field, formData.get("value"));
  const db = createAdminClient();
  if ("error" in parsed) {
    if (parsed.error === "empty") {
      await db.from("conversation_attributes").delete().eq("conversation_id", conversation.id).eq("field_id", field.id);
      revalidatePath(revalidate);
    }
    return;
  }
  await db.from("conversation_attributes").upsert(
    { conversation_id: conversation.id, seller_id: seller.id, field_id: field.id, value: parsed.value, message_id: null, image_url: null, source: "seller" },
    { onConflict: "conversation_id,field_id" },
  );
  if (field.shopify_key && !field.shopify_key.startsWith("$")) {
    runInBackground(async () => (await import("@/lib/shopify-sync")).syncCollectedInfoToShopify(conversation.id));
  }
  revalidatePath(revalidate);
}

export async function clearAttribute(conversationId: string, fieldId: string, revalidate: string) {
  const { seller, conversation } = await ownConversation(conversationId);
  const field = await ownField(seller.id, fieldId);
  await createAdminClient().from("conversation_attributes").delete().eq("conversation_id", conversation.id).eq("field_id", field.id);
  revalidatePath(revalidate);
}

export type SendTemplateState = { error?: string; ok?: boolean } | undefined;

/** Sends any approved template to the customer (works outside WhatsApp's 24h window). */
export async function sendTemplateToConversation(
  conversationId: string,
  revalidate: string,
  _prev: SendTemplateState,
  formData: FormData,
): Promise<SendTemplateState> {
  const { seller, conversation } = await ownConversation(conversationId);
  if (seller.suspended) return { error: "Store suspended" };
  const db = createAdminClient();
  const { data: template } = await db
    .from("whatsapp_templates")
    .select("*")
    .eq("id", String(formData.get("template_id") ?? ""))
    .eq("seller_id", seller.id)
    .maybeSingle<WaTemplate>();
  if (!template) return { error: "Choose a template" };

  const values: Record<string, string> = {};
  for (const slot of templateSlots(template)) values[slot.key] = String(formData.get(`val:${slot.key}`) ?? "").trim();

  let media: HeaderMediaParam | null = null;
  const mediaId = String(formData.get("media_id") ?? "");
  if (mediaId.startsWith("field:")) {
    // The customer's own photo (collected info) as the header image.
    const link = (await loadFieldContext(db, conversation.id)).photos[mediaId.slice(6)];
    if (!link) return { error: "This photo isn't available anymore" };
    media = { type: "image", link };
  } else if (mediaId) {
    const { data } = await db.from("template_media").select("*").eq("id", mediaId).eq("seller_id", seller.id).maybeSingle<TemplateMedia>();
    media = mediaParam(data);
  }

  const res = await sendTemplate(seller, { to: conversation.customer_phone, template, values, media });
  const row = {
    conversation_id: conversation.id,
    seller_id: seller.id,
    direction: "outbound",
    sender: "seller",
    body: `${res.text}\n— template "${template.name}"`,
  };
  if (!res.ok) {
    // Nothing reached the customer: keep the form open with the error instead of logging a failed message.
    return { error: res.error };
  }
  await db.from("messages").insert({ ...row, media_url: res.mediaUrl, wa_message_id: res.waId, wa_status: "sent" });
  await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", conversation.id);
  revalidatePath(revalidate);
  return { ok: true };
}
