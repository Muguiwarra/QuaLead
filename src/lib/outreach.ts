import "server-only";
import { changeOrderStatus } from "@/lib/order-service";
import { formatMoney, summarizeItems } from "@/lib/orders";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Lead, Order, OrderItem, Product, Seller } from "@/lib/types";
import { sellerCreds, sendTemplateMessage } from "@/lib/whatsapp";

type Db = ReturnType<typeof createAdminClient>;

async function logTemplate(
  db: Db,
  row: { conversation_id: string; seller_id: string; order_id?: string; lead_id?: string },
  body: string,
  result: { waId?: string; error?: string },
) {
  await db.from("messages").insert({
    ...row,
    direction: "outbound",
    sender: "system",
    body,
    wa_message_id: result.waId ?? null,
    wa_status: result.waId ? "sent" : "failed",
    error: result.error ?? null,
  });
  await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", row.conversation_id);
}

/**
 * Order confirmation template. Body variables:
 *   {{1}} customer name  {{2}} store name  {{3}} items  {{4}} total
 */
export async function sendOrderConfirmation(orderId: string): Promise<{ ok: boolean; error?: string }> {
  const db = createAdminClient();
  const { data: order } = await db.from("orders").select("*").eq("id", orderId).single<Order>();
  if (!order) return { ok: false, error: "Order not found" };
  const [{ data: seller }, { data: items }] = await Promise.all([
    db.from("sellers").select("*").eq("id", order.seller_id).single<Seller>(),
    db.from("order_items").select("*").eq("order_id", order.id).order("created_at").returns<OrderItem[]>(),
  ]);
  if (!seller) return { ok: false, error: "Seller not found" };

  const summary = summarizeItems(items ?? []);
  const total = order.total != null ? formatMoney(Number(order.total), order.currency) : "to be confirmed";
  const label = `Order confirmation request (template "${seller.wa_order_template_name}"): ${summary} — Total: ${total}`;
  const row = { conversation_id: order.conversation_id, seller_id: order.seller_id, order_id: order.id };

  try {
    const waId = await sendTemplateMessage(sellerCreds(seller), {
      to: order.customer_phone,
      templateName: seller.wa_order_template_name,
      languageCode: seller.wa_order_template_language,
      bodyParameters: [order.customer_name, seller.store_name, summary, total],
    });
    await logTemplate(db, row, label, { waId });
    await changeOrderStatus(db, order, "awaiting_confirmation", null, { confirmation_sent_at: new Date().toISOString() });
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await logTemplate(db, row, label, { error });
    await changeOrderStatus(db, order, "failed", `WhatsApp: ${error}`);
    return { ok: false, error };
  }
}

/**
 * Lead follow-up template. Body variables:
 *   {{1}} prospect name  {{2}} store name  {{3}} product they're interested in
 */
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
  const params = [lead.customer_name || "there", seller.store_name, interest || "our products"];
  const label = `Lead follow-up (template "${seller.wa_lead_template_name}") about: ${params[2]}`;
  const row = { conversation_id: lead.conversation_id, seller_id: lead.seller_id, lead_id: lead.id };

  try {
    const waId = await sendTemplateMessage(sellerCreds(seller), {
      to: lead.customer_phone,
      templateName: seller.wa_lead_template_name,
      languageCode: seller.wa_lead_template_language,
      bodyParameters: params,
    });
    await logTemplate(db, row, label, { waId });
    await db
      .from("leads")
      .update({ status: "contacted", status_reason: null, contacted_at: new Date().toISOString() })
      .eq("id", lead.id);
    return { ok: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await logTemplate(db, row, label, { error });
    await db.from("leads").update({ status: "failed", status_reason: `WhatsApp: ${error}` }).eq("id", lead.id);
    return { ok: false, error };
  }
}
