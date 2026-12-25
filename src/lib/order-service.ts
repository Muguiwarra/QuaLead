import "server-only";
import { runInBackground } from "@/lib/background";
import { computeTotal, type ResolvedLine } from "@/lib/orders";
import { deliverOrderEvent } from "@/lib/seller-webhook";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { Conversation, Order, OrderStatus, Seller } from "@/lib/types";

type Db = ReturnType<typeof createAdminClient>;

/** One WhatsApp thread per (seller, customer phone). */
export async function getOrCreateConversation(
  db: Db,
  sellerId: string,
  phone: string,
  name?: string | null,
): Promise<Conversation> {
  const { data: existing } = await db
    .from("conversations")
    .select("*")
    .eq("seller_id", sellerId)
    .eq("customer_phone", phone)
    .maybeSingle<Conversation>();
  if (existing) {
    if (name && !existing.customer_name) {
      await db.from("conversations").update({ customer_name: name }).eq("id", existing.id);
      existing.customer_name = name;
    }
    return existing;
  }
  const { data, error } = await db
    .from("conversations")
    .upsert(
      { seller_id: sellerId, customer_phone: phone, customer_name: name ?? null },
      { onConflict: "seller_id,customer_phone" },
    )
    .select("*")
    .single<Conversation>();
  if (error || !data) throw new Error(`Could not create conversation: ${error?.message}`);
  return data;
}

export async function insertOrder(
  db: Db,
  seller: Seller,
  input: {
    conversationId: string;
    customerName: string;
    customerAddress: string;
    customerPhone: string;
    customerPhoneRaw: string;
    note?: string | null;
    externalId?: string | null;
    leadId?: string | null;
    source: Order["source"];
    status: OrderStatus;
    lines: ResolvedLine[];
    /** Defaults to the sum of the lines (imports pass the shop's total, with shipping and discounts). */
    total?: number;
    currency?: string;
    extra?: Partial<Order>;
  },
): Promise<Order> {
  const now = new Date().toISOString();
  const { data: order, error } = await db
    .from("orders")
    .insert({
      seller_id: seller.id,
      conversation_id: input.conversationId,
      lead_id: input.leadId ?? null,
      source: input.source,
      external_id: input.externalId ?? null,
      customer_name: input.customerName,
      customer_address: input.customerAddress,
      customer_phone: input.customerPhone,
      customer_phone_raw: input.customerPhoneRaw,
      note: input.note ?? null,
      currency: input.currency || seller.currency,
      total: input.total ?? computeTotal(input.lines),
      status: input.status,
      confirmed_at: input.status === "confirmed" ? now : null,
      ...input.extra,
    })
    .select("*")
    .single<Order>();
  if (error || !order) throw Object.assign(new Error(error?.message ?? "insert failed"), { code: error?.code });

  const { error: itemsError } = await db
    .from("order_items")
    .insert(input.lines.map((l) => ({ ...l, order_id: order.id })));
  if (itemsError) {
    await db.from("orders").delete().eq("id", order.id);
    throw new Error(`Could not save order items: ${itemsError.message}`);
  }
  // A new order starts a new round of confirmation requests.
  await db.from("conversations").update({ confirmation_asks: 0 }).eq("id", input.conversationId);
  return order;
}

/** Single place where order statuses change, so the seller's webhook always fires. */
export async function changeOrderStatus(
  db: Db,
  order: Pick<Order, "id" | "seller_id" | "status">,
  status: OrderStatus,
  reason: string | null,
  extra: Partial<Order> = {},
) {
  const now = new Date().toISOString();
  const { error } = await db
    .from("orders")
    .update({
      status,
      status_reason: reason,
      ...(status === "confirmed" ? { confirmed_at: now } : {}),
      ...(status === "cancelled" ? { cancelled_at: now } : {}),
      ...extra,
    })
    .eq("id", order.id);
  if (error) throw new Error(error.message);

  const previous = order.status;
  order.status = status;
  if (previous !== status) {
    runInBackground(() =>
      deliverOrderEvent(order.seller_id, "order.status_changed", order.id, { previous_status: previous }),
    );
    // Mirror the status as a tag on the linked Shopify order (no-op when not linked).
    runInBackground(async () => (await import("@/lib/shopify-sync")).syncShopifyStatus(order.id));
  }
}

export function emitOrderCreated(order: Pick<Order, "id" | "seller_id">) {
  runInBackground(() => deliverOrderEvent(order.seller_id, "order.created", order.id));
}
