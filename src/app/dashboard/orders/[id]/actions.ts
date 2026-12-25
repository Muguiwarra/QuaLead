"use server";

import { revalidatePath } from "next/cache";
import { changeOrderStatus } from "@/lib/order-service";
import { sendOrderConfirmation } from "@/lib/outreach";
import { pushOrderToShopify, syncShopifyStatus } from "@/lib/shopify-sync";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Order, OrderStatus } from "@/lib/types";

async function ownOrder(orderId: string) {
  const { supabase, seller } = await getCurrentSeller();
  const { data: order } = await supabase.from("orders").select("*").eq("id", orderId).single<Order>();
  if (!order || order.seller_id !== seller.id) throw new Error("Order not found");
  return { seller, order };
}

export async function resendConfirmation(orderId: string) {
  const { seller } = await ownOrder(orderId);
  if (seller.suspended) throw new Error("Store suspended");
  await sendOrderConfirmation(orderId);
  revalidatePath(`/dashboard/orders/${orderId}`);
}

export async function setStatus(orderId: string, status: OrderStatus) {
  const { order } = await ownOrder(orderId);
  const db = createAdminClient();
  await changeOrderStatus(db, order, status, "Set manually by the store");
  await db.from("messages").insert({
    conversation_id: order.conversation_id,
    seller_id: order.seller_id,
    order_id: order.id,
    direction: "outbound",
    sender: "system",
    body: `Order ${order.id.slice(0, 8).toUpperCase()} set to "${status}" by the store.`,
  });
  revalidatePath(`/dashboard/orders/${orderId}`);
}

/** Linked order: re-apply the status tag. WhatsApp order not on Shopify yet: create it. */
export async function syncShopify(orderId: string) {
  const { order } = await ownOrder(orderId);
  if (order.shopify_order_id) await syncShopifyStatus(order.id);
  else await pushOrderToShopify(order.id, { force: true });
  revalidatePath(`/dashboard/orders/${orderId}`);
}
