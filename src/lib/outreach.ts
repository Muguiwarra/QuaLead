import "server-only";
import { changeOrderStatus } from "@/lib/order-service";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendBoundTemplate } from "@/lib/template-service";
import type { Conversation, Lead, Order, OrderItem, Product, Seller } from "@/lib/types";

type Db = ReturnType<typeof createAdminClient>;

async function logTemplate(
  db: Db,
  row: { conversation_id: string; seller_id: string; order_id?: string; lead_id?: string },
  body: string,
  result: { waId?: string; error?: string; mediaUrl?: string | null },
) {
  await db.from("messages").insert({
    ...row,
    direction: "outbound",
    sender: "system",
    body,
    media_url: result.mediaUrl ?? null,
    wa_message_id: result.waId ?? null,
    wa_status: result.waId ? "sent" : "failed",
    error: result.error ?? null,
  });
  await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", row.conversation_id);
}

/** Order confirmation: the template, variables and header media the seller chose (Templates page). */
export async function sendOrderConfirmation(orderId: string): Promise<{ ok: boolean; error?: string }> {
  const db = createAdminClient();
  const { data: order } = await db.from("orders").select("*").eq("id", orderId).single<Order>();
  if (!order) return { ok: false, error: "Order not found" };
  const [{ data: seller }, { data: items }] = await Promise.all([
    db.from("sellers").select("*").eq("id", order.seller_id).single<Seller>(),
    db.from("order_items").select("*").eq("order_id", order.id).order("created_at").returns<OrderItem[]>(),
  ]);
  if (!seller) return { ok: false, error: "Seller not found" };

  const row = { conversation_id: order.conversation_id, seller_id: order.seller_id, order_id: order.id };
  const res = await sendBoundTemplate(db, "order_confirmation", order.customer_phone, { seller, order, items: items ?? [], conversationId: order.conversation_id });
  const body = `${res.label}${res.text ? `:\n${res.text}` : ""}`;
  if (res.ok) {
    await logTemplate(db, row, body, { waId: res.waId, mediaUrl: res.mediaUrl });
    await changeOrderStatus(db, order, "awaiting_confirmation", null, { confirmation_sent_at: new Date().toISOString() });
    return { ok: true };
  }
  await logTemplate(db, row, body, { error: res.error });
  await changeOrderStatus(db, order, "failed", `WhatsApp: ${res.error}`);
  return { ok: false, error: res.error };
}

/** Lead follow-up: the template, variables and header media the seller chose (Templates page). */
export async function sendLeadIntro(leadId: string): Promise<{ ok: boolean; error?: string }> {
  const db = createAdminClient();
  const { data: lead } = await db.from("leads").select("*").eq("id", leadId).single<Lead>();
  if (!lead) return { ok: false, error: "Lead not found" };
  const { data: seller } = await db.from("sellers").select("*").eq("id", lead.seller_id).single<Seller>();
  if (!seller) return { ok: false, error: "Seller not found" };

  let interest = lead.product_interest;
  if (lead.product_id) {
    const { data: p } = await db.from("products").select("name").eq("id", lead.product_id).maybeSingle<Pick<Product, "name">>();
    interest = p?.name ?? interest;
  }
  const row = { conversation_id: lead.conversation_id, seller_id: lead.seller_id, lead_id: lead.id };
  const { data: conversation } = await db.from("conversations").select("customer_name, customer_phone").eq("id", lead.conversation_id).maybeSingle<Pick<Conversation, "customer_name" | "customer_phone">>();
  const res = await sendBoundTemplate(db, "lead_followup", lead.customer_phone, { seller, lead, conversation, productInterest: interest, conversationId: lead.conversation_id });
  const body = `${res.label}${res.text ? `:\n${res.text}` : ""}`;
  if (res.ok) {
    await logTemplate(db, row, body, { waId: res.waId, mediaUrl: res.mediaUrl });
    await db
      .from("leads")
      .update({ status: "contacted", status_reason: null, contacted_at: new Date().toISOString() })
      .eq("id", lead.id);
    return { ok: true };
  }
  await logTemplate(db, row, body, { error: res.error });
  await db.from("leads").update({ status: "failed", status_reason: `WhatsApp: ${res.error}` }).eq("id", lead.id);
  return { ok: false, error: res.error };
}
