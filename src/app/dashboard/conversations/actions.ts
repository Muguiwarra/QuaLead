"use server";

import { revalidatePath } from "next/cache";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Conversation } from "@/lib/types";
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
