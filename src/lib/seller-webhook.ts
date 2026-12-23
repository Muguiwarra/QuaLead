import "server-only";
import { createHmac } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertPublicHttpsUrl } from "@/lib/url-safety";
import type { Order, OrderItem, OrderStatus, Seller } from "@/lib/types";

export type OrderEvent = "order.created" | "order.status_changed" | "test";

const RETRY_DELAYS_MS = [0, 2_000, 8_000];

export function signPayload(secret: string, timestamp: string, body: string) {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

export async function buildOrderPayload(orderId: string) {
  const db = createAdminClient();
  const { data: order } = await db.from("orders").select("*, order_items(*)").eq("id", orderId).single<
    Order & { order_items: OrderItem[] }
  >();
  if (!order) return null;
  let leadExternalId: string | null = null;
  if (order.lead_id) {
    const { data: lead } = await db.from("leads").select("external_id").eq("id", order.lead_id).maybeSingle();
    leadExternalId = lead?.external_id ?? null;
  }
  return {
    id: order.id,
    external_id: order.external_id,
    source: order.source,
    lead_id: order.lead_id,
    lead_external_id: leadExternalId,
    status: order.status,
    status_reason: order.status_reason,
    customer_name: order.customer_name,
    customer_phone: order.customer_phone,
    customer_address: order.customer_address,
    note: order.note,
    total: order.total != null ? Number(order.total) : null,
    currency: order.currency,
    items: order.order_items.map((i) => ({
      product_id: i.product_id,
      name: i.product_name,
      quantity: i.quantity,
      unit_price: i.unit_price != null ? Number(i.unit_price) : null,
    })),
    confirmed_at: order.confirmed_at,
    cancelled_at: order.cancelled_at,
    created_at: order.created_at,
    updated_at: order.updated_at,
  };
}

/** Total attempts (inline + scheduled) before a delivery is given up. */
export const MAX_DELIVERY_ATTEMPTS = 12;
/** Scheduled retries stop after this age. */
export const MAX_RETRY_AGE_MS = 3 * 24 * 3600 * 1000;

/** Delay before the next scheduled retry: 5 min, 10, 20, 40… capped at 6 h. */
export function nextRetryDelayMs(totalAttempts: number) {
  const minutes = Math.min(5 * 2 ** Math.max(0, totalAttempts - RETRY_DELAYS_MS.length), 360);
  return minutes * 60_000;
}

const isRetryable = (status?: number) =>
  status == null || status >= 500 || status === 408 || status === 429 || (status >= 300 && status < 400);

/**
 * POSTs an order event to the seller's status webhook URL, signed with their webhook secret.
 * Fresh events are tried up to 3 times inline; failures are then retried by the cron job
 * (/api/cron/retry-webhooks) with exponential backoff. Every attempt is logged in webhook_deliveries.
 */
export async function deliverOrderEvent(
  sellerId: string,
  event: OrderEvent,
  orderId: string | null,
  extra: { previous_status?: OrderStatus } = {},
  existingDeliveryId?: string,
  opts: { inlineRetries?: boolean } = {},
) {
  const inlineRetries = opts.inlineRetries ?? !existingDeliveryId;
  const db = createAdminClient();
  const { data: seller } = await db.from("sellers").select("*").eq("id", sellerId).single<Seller>();

  let deliveryId = existingDeliveryId;
  let previousAttempts = 0;
  let createdAt = Date.now();
  if (deliveryId) {
    const { data } = await db.from("webhook_deliveries").select("attempts, created_at").eq("id", deliveryId).single();
    previousAttempts = data?.attempts ?? 0;
    createdAt = data ? new Date(data.created_at).getTime() : createdAt;
  }

  if (!seller?.status_webhook_url) {
    if (deliveryId) {
      await db.from("webhook_deliveries").update({ next_retry_at: null, error: "No status webhook URL configured" }).eq("id", deliveryId);
    }
    return { ok: false, error: "No status webhook URL configured" };
  }

  const order = orderId ? await buildOrderPayload(orderId) : null;
  const payload = {
    event,
    created_at: new Date().toISOString(),
    data: { order: order ? { ...order, ...extra } : null },
  };

  if (!deliveryId) {
    const { data } = await db
      .from("webhook_deliveries")
      .insert({ seller_id: seller.id, order_id: orderId, event, url: seller.status_webhook_url, payload })
      .select("id")
      .single();
    deliveryId = data?.id;
  }
  const body = JSON.stringify({ id: deliveryId, ...payload });

  let last: { status?: number; text?: string; error?: string } = {};
  try {
    await assertPublicHttpsUrl(seller.status_webhook_url);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    // A DNS hiccup may pass; a private/invalid URL won't.
    const attempts = previousAttempts + 1;
    const retry =
      error.includes("could not be resolved") && attempts < MAX_DELIVERY_ATTEMPTS && Date.now() - createdAt <= MAX_RETRY_AGE_MS;
    if (deliveryId) {
      await db
        .from("webhook_deliveries")
        .update({
          attempts,
          error,
          next_retry_at: retry ? new Date(Date.now() + nextRetryDelayMs(attempts)).toISOString() : null,
        })
        .eq("id", deliveryId);
    }
    return { ok: false, error };
  }

  const delays = inlineRetries ? RETRY_DELAYS_MS : [0];
  let attempts = previousAttempts;
  for (const delay of delays) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    attempts++;
    const timestamp = Math.floor(Date.now() / 1000).toString();
    try {
      const res = await fetch(seller.status_webhook_url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Qualead-Webhooks/1.0",
          "X-Qualead-Event": event,
          "X-Qualead-Delivery": deliveryId ?? "",
          "X-Qualead-Timestamp": timestamp,
          "X-Qualead-Signature": signPayload(seller.status_webhook_secret, timestamp, body),
        },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
        cache: "no-store",
      });
      last = { status: res.status, text: (await res.text().catch(() => "")).slice(0, 1000) };
    } catch (e) {
      last = { error: e instanceof Error ? e.message : String(e) };
    }

    const ok = last.status != null && last.status >= 200 && last.status < 300;
    const giveUp =
      !isRetryable(last.status) || attempts >= MAX_DELIVERY_ATTEMPTS || Date.now() - createdAt > MAX_RETRY_AGE_MS;
    if (deliveryId) {
      await db
        .from("webhook_deliveries")
        .update({
          attempts,
          status_code: last.status ?? null,
          response_body: last.text ?? null,
          error: ok ? null : (last.error ?? `HTTP ${last.status}`),
          delivered_at: ok ? new Date().toISOString() : null,
          next_retry_at: ok || giveUp ? null : new Date(Date.now() + nextRetryDelayMs(attempts)).toISOString(),
        })
        .eq("id", deliveryId);
    }
    if (ok) return { ok: true, status: last.status };
    if (giveUp) break;
  }
  return { ok: false, error: last.error ?? `HTTP ${last.status}`, status: last.status };
}
