import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, ORDER_API_COLUMNS, requireApiSeller } from "@/lib/api-auth";
import { emitOrderCreated, getOrCreateConversation, insertOrder } from "@/lib/order-service";
import { resolveItems } from "@/lib/orders";
import { sendOrderConfirmation } from "@/lib/outreach";
import { normalizePhone } from "@/lib/phone";
import { createAdminClient } from "@/lib/supabase/admin";
import { ORDER_STATUSES, type Product } from "@/lib/types";

export const maxDuration = 60;

const itemSchema = z.preprocess(
  (raw) => {
    if (raw && typeof raw === "object") {
      const r = raw as Record<string, unknown>;
      return { name: r.name ?? r.product_name ?? r.product ?? r.sku, quantity: r.quantity ?? r.qty ?? 1 };
    }
    return raw;
  },
  z.object({ name: z.string().trim().min(1).max(300), quantity: z.coerce.number().int().positive().max(10_000) }),
);

const orderSchema = z.preprocess(
  (raw) => (raw && typeof raw === "object" ? { ...raw, items: (raw as Record<string, unknown>).items ?? (raw as Record<string, unknown>).products } : raw),
  z.object({
    external_id: z.coerce.string().trim().min(1).max(200).optional(),
    customer_name: z.string().trim().min(1).max(200),
    customer_phone: z.coerce.string().trim().min(5).max(40),
    customer_address: z.string().trim().min(1).max(1000),
    note: z.string().trim().max(1000).optional(),
    items: z.array(itemSchema).min(1).max(100),
  }),
);

/** POST /api/v1/orders — the shop pushes a new order; we start the WhatsApp confirmation. */
export async function POST(request: Request) {
  const seller = await requireApiSeller(request);
  if (seller instanceof Response) return seller;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Body must be valid JSON");
  }
  const parsed = orderSchema.safeParse(body);
  if (!parsed.success) return jsonError(422, "Invalid order", z.flattenError(parsed.error).fieldErrors);
  const input = parsed.data;

  const phone = normalizePhone(input.customer_phone, seller.default_country_code);
  if (!phone) {
    return jsonError(422, "Invalid customer_phone", {
      customer_phone: ["Use international format (e.g. +212612345678) or set a default country code in your store settings."],
    });
  }

  const db = createAdminClient();
  if (input.external_id) {
    const { data: existing } = await db
      .from("orders")
      .select("id, status")
      .eq("seller_id", seller.id)
      .eq("external_id", input.external_id)
      .maybeSingle();
    if (existing) return Response.json({ order_id: existing.id, status: existing.status, duplicate: true });
  }

  const { data: products } = await db.from("products").select("*").eq("seller_id", seller.id).returns<Product[]>();
  const { lines, unmatched } = resolveItems(products ?? [], input.items);

  let order;
  try {
    const conversation = await getOrCreateConversation(db, seller.id, phone, input.customer_name);
    order = await insertOrder(db, seller, {
      conversationId: conversation.id,
      customerName: input.customer_name,
      customerAddress: input.customer_address,
      customerPhone: phone,
      customerPhoneRaw: input.customer_phone,
      note: input.note,
      externalId: input.external_id,
      source: "api",
      status: "pending",
      lines,
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return jsonError(409, "An order with this external_id already exists");
    console.error("[api/orders] insert failed", e);
    return jsonError(500, "Could not save the order");
  }

  emitOrderCreated(order);
  after(() => sendOrderConfirmation(order.id));

  return Response.json(
    {
      order_id: order.id,
      status: order.status,
      customer_phone: phone,
      total: order.total,
      currency: order.currency,
      warnings: unmatched.length ? [`Not in your catalog (saved without price): ${unmatched.join(", ")}`] : [],
    },
    { status: 201 },
  );
}

/**
 * GET /api/v1/orders — list/sync orders.
 * Query: status, external_id, updated_since (ISO date), limit (≤100, default 50).
 * Sorted by updated_at ascending: pass the last updated_at as updated_since to page through changes.
 */
export async function GET(request: NextRequest) {
  const seller = await requireApiSeller(request);
  if (seller instanceof Response) return seller;
  const p = request.nextUrl.searchParams;

  let query = createAdminClient()
    .from("orders")
    .select(ORDER_API_COLUMNS)
    .eq("seller_id", seller.id)
    .order("updated_at", { ascending: true })
    .limit(Math.min(100, Math.max(1, Number(p.get("limit")) || 50)));

  const status = p.get("status");
  if (status) {
    if (!ORDER_STATUSES.includes(status as never)) return jsonError(422, `status must be one of ${ORDER_STATUSES.join(", ")}`);
    query = query.eq("status", status);
  }
  const externalId = p.get("external_id");
  if (externalId) query = query.eq("external_id", externalId);
  const since = p.get("updated_since");
  if (since) {
    if (Number.isNaN(Date.parse(since))) return jsonError(422, "updated_since must be an ISO date");
    query = query.gt("updated_at", new Date(since).toISOString());
  }

  const { data, error } = await query;
  if (error) return jsonError(500, "Could not load orders");
  return Response.json({ data, next_updated_since: data.at(-1)?.updated_at ?? since ?? null });
}
