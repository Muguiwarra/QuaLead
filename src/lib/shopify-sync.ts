import "server-only";
import { isUuid } from "@/lib/api-auth";
import { env } from "@/lib/env";
import { emitOrderCreated, getOrCreateConversation, insertOrder } from "@/lib/order-service";
import { resolveItems, type ResolvedLine } from "@/lib/orders";
import { sendOrderConfirmation } from "@/lib/outreach";
import { cleanProperties, fieldValuesFromOrder, mergeProperties, saveOrderFieldValues, shopifyPropertiesFor } from "@/lib/order-fields";
import { normalizePhone } from "@/lib/phone";
import { legacyId, loadConnection, markError, orderGid, shopifyGraphql } from "@/lib/shopify";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  orderChannel,
  type Channel,
  type CollectionField,
  type OrderProperty,
  type Order,
  type OrderItem,
  type OrderStatus,
  type Product,
  type Seller,
  type ShopifyConnection,
} from "@/lib/types";

// Tags are the only per-order labels merchants see (and can filter on) in the Shopify order list.
export const STATUS_TAGS: Record<OrderStatus, string> = {
  pending: "Qualead: Pending",
  awaiting_confirmation: "Qualead: Awaiting confirmation",
  confirmed: "Qualead: Confirmed",
  cancelled: "Qualead: Cancelled",
  failed: "Qualead: Not reached",
};
export const SOURCE_TAGS: Record<Channel, string> = { whatsapp: "Source: WhatsApp", form: "Source: Form" };
const NO_PHONE_TAG = "Qualead: No phone";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function logSystem(order: Pick<Order, "id" | "seller_id" | "conversation_id">, body: string, error?: string) {
  await createAdminClient().from("messages").insert({
    conversation_id: order.conversation_id,
    seller_id: order.seller_id,
    order_id: order.id,
    direction: "outbound",
    sender: "system",
    body,
    error: error ?? null,
  });
}

async function addTags(conn: ShopifyConnection, shopifyOrderId: string, tags: string[]) {
  const data = await shopifyGraphql<{ tagsAdd: { userErrors: { message: string }[] } }>(
    conn,
    `mutation ($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { message } } }`,
    { id: orderGid(shopifyOrderId), tags },
  );
  if (data.tagsAdd.userErrors.length) throw new Error(data.tagsAdd.userErrors.map((e) => e.message).join("; "));
}

async function removeTags(conn: ShopifyConnection, shopifyOrderId: string, tags: string[]) {
  const data = await shopifyGraphql<{ tagsRemove: { userErrors: { message: string }[] } }>(
    conn,
    `mutation ($id: ID!, $tags: [String!]!) { tagsRemove(id: $id, tags: $tags) { userErrors { message } } }`,
    { id: orderGid(shopifyOrderId), tags },
  );
  if (data.tagsRemove.userErrors.length) throw new Error(data.tagsRemove.userErrors.map((e) => e.message).join("; "));
}

// ---------------------------------------------------------------------------
// Shopify → Qualead: a new store order starts the WhatsApp confirmation.
// ---------------------------------------------------------------------------

interface ShopifyAddress {
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  province?: string | null;
  zip?: string | null;
  country?: string | null;
  phone?: string | null;
}

export interface ShopifyOrderPayload {
  id: number | string;
  name?: string;
  source_identifier?: string | null;
  cancelled_at?: string | null;
  phone?: string | null;
  note?: string | null;
  currency?: string;
  total_price?: string;
  customer?: { first_name?: string | null; last_name?: string | null; phone?: string | null; default_address?: ShopifyAddress | null } | null;
  shipping_address?: ShopifyAddress | null;
  billing_address?: ShopifyAddress | null;
  line_items?: {
    title?: string;
    variant_title?: string | null;
    sku?: string | null;
    quantity?: number;
    price?: string;
    /** Personalization entered on the product page (e.g. the child's first name and photo). */
    properties?: { name?: string; value?: unknown }[] | null;
  }[];
  /** Order-level attributes (cart attributes / additional details). */
  note_attributes?: { name?: string; value?: unknown }[] | null;
}

const joinName = (a?: { first_name?: string | null; last_name?: string | null } | null) =>
  [a?.first_name, a?.last_name].filter((s) => s?.trim()).join(" ").trim();

export async function importShopifyOrder(conn: ShopifyConnection, payload: ShopifyOrderPayload): Promise<void> {
  const db = createAdminClient();
  const shopifyId = String(payload.id);

  // Orders Qualead created itself come back through this webhook: just link them.
  if (payload.source_identifier && isUuid(payload.source_identifier)) {
    const { data: own } = await db
      .from("orders")
      .select("id, shopify_order_id")
      .eq("id", payload.source_identifier)
      .eq("seller_id", conn.seller_id)
      .maybeSingle();
    if (own) {
      if (!own.shopify_order_id) {
        await db.from("orders").update({ shopify_order_id: shopifyId, shopify_order_name: payload.name ?? null }).eq("id", own.id);
      }
      return;
    }
  }
  if (!conn.import_orders || payload.cancelled_at) return;

  const { data: existing } = await db.from("orders").select("id").eq("seller_id", conn.seller_id).eq("shopify_order_id", shopifyId).maybeSingle();
  if (existing) return; // webhook retry

  const { data: seller } = await db.from("sellers").select("*").eq("id", conn.seller_id).single<Seller>();
  if (!seller || seller.suspended) return;

  const ship = payload.shipping_address ?? payload.billing_address ?? payload.customer?.default_address ?? null;
  const rawPhone = ship?.phone || payload.phone || payload.customer?.phone || payload.billing_address?.phone || "";
  const phone = rawPhone ? normalizePhone(rawPhone, seller.default_country_code) : null;
  if (!phone) {
    // Can't confirm on WhatsApp without a number: flag it on Shopify so the team calls instead.
    await addTags(conn, shopifyId, [NO_PHONE_TAG, SOURCE_TAGS.form]).catch((e) => markError(conn.seller_id, `Tagging order ${payload.name}: ${errMsg(e)}`));
    return;
  }

  const name = ship?.name?.trim() || joinName(ship) || joinName(payload.customer) || payload.name || "Customer";
  const address = [ship?.address1, ship?.address2, ship?.city, ship?.province, ship?.zip, ship?.country]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(", ");

  const { data: products } = await db.from("products").select("*").eq("seller_id", seller.id).returns<Product[]>();
  const lines: ResolvedLine[] = (payload.line_items ?? []).map((li) => {
    const title = li.title?.trim() || "Item";
    const quantity = Math.max(1, Math.floor(li.quantity ?? 1));
    // Match the Qualead catalog by SKU, then by product title.
    const match =
      (li.sku && resolveItems(products ?? [], [{ name: li.sku, quantity }]).lines[0]?.product_id) ||
      resolveItems(products ?? [], [{ name: title, quantity }]).lines[0]?.product_id ||
      null;
    const price = li.price != null && li.price !== "" ? Number(li.price) : null;
    return {
      product_id: match,
      product_name: li.variant_title ? `${title} (${li.variant_title})` : title,
      quantity,
      unit_price: price != null && Number.isFinite(price) ? price : null,
      properties: cleanProperties(li.properties),
    };
  });
  const attributes = cleanProperties(payload.note_attributes);
  if (!lines.length) return;

  const total = payload.total_price != null ? Number(payload.total_price) : null;
  let order: Order;
  try {
    const conversation = await getOrCreateConversation(db, seller.id, phone, name);
    order = await insertOrder(db, seller, {
      conversationId: conversation.id,
      customerName: name.slice(0, 200),
      customerAddress: (address || "(no address on the Shopify order)").slice(0, 1000),
      customerPhone: phone,
      customerPhoneRaw: rawPhone,
      note: payload.note?.slice(0, 1000) || null,
      source: "shopify",
      status: "pending",
      lines,
      total: total != null && Number.isFinite(total) ? total : undefined,
      currency: payload.currency,
      extra: { shopify_order_id: shopifyId, shopify_order_name: payload.name ?? null, attributes },
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return; // a concurrent delivery already imported it
    await markError(conn.seller_id, `Importing Shopify order ${payload.name}: ${errMsg(e)}`);
    return;
  }

  emitOrderCreated(order);

  // What the customer already gave on the order form (child's name, photo…) counts as collected info:
  // the AI won't ask for it again, and templates can use it. Done before the confirmation is sent.
  const { data: fields } = await db
    .from("collection_fields")
    .select("*")
    .eq("seller_id", seller.id)
    .eq("active", true)
    .not("shopify_key", "is", null)
    .returns<CollectionField[]>();
  const found = fieldValuesFromOrder(fields ?? [], {
    customerName: name,
    phone: `+${phone}`,
    city: ship?.city?.trim() ?? "",
    address,
    items: lines.map((l) => ({ product_name: l.product_name, quantity: l.quantity, properties: l.properties ?? [] })),
    attributes,
  });
  await saveOrderFieldValues(db, seller.id, order.conversation_id, found).catch((e) => console.error("[shopify] saving order info", e));

  try {
    await addTags(conn, shopifyId, [SOURCE_TAGS.form, STATUS_TAGS.pending]);
    await db.from("orders").update({ shopify_synced_at: new Date().toISOString(), shopify_sync_error: null }).eq("id", order.id);
  } catch (e) {
    await db.from("orders").update({ shopify_sync_error: errMsg(e).slice(0, 500) }).eq("id", order.id);
  }
  await logSystem(order, `Order imported from Shopify ${payload.name ?? `#${shopifyId}`}.`);
  await sendOrderConfirmation(order.id);
}

// ---------------------------------------------------------------------------
// Qualead → Shopify: confirmation status as order tags.
// ---------------------------------------------------------------------------

/** Puts the order's current Qualead status tag on its Shopify order (and removes the others). */
export async function syncShopifyStatus(orderId: string): Promise<void> {
  const db = createAdminClient();
  const read = () =>
    db.from("orders").select("id, seller_id, status, shopify_order_id").eq("id", orderId).maybeSingle<Pick<Order, "id" | "seller_id" | "status" | "shopify_order_id">>();
  let { data: order } = await read();
  if (!order?.shopify_order_id) return;
  const conn = await loadConnection(order.seller_id);
  if (!conn) return;

  // Status changes can come in quick succession: re-check so the last write wins.
  for (let i = 0; i < 3 && order?.shopify_order_id; i++) {
    const status: OrderStatus = order.status;
    try {
      await removeTags(conn, order.shopify_order_id, Object.values(STATUS_TAGS).filter((t) => t !== STATUS_TAGS[status]));
      await addTags(conn, order.shopify_order_id, [STATUS_TAGS[status]]);
      await db.from("orders").update({ shopify_synced_at: new Date().toISOString(), shopify_sync_error: null }).eq("id", order.id);
    } catch (e) {
      await db.from("orders").update({ shopify_sync_error: errMsg(e).slice(0, 500) }).eq("id", order.id);
      return;
    }
    ({ data: order } = await read());
    if (order?.status === status) return;
  }
}

// ---------------------------------------------------------------------------
// Qualead → Shopify: orders taken by the AI on WhatsApp.
// ---------------------------------------------------------------------------

function splitName(full: string) {
  const parts = full.trim().split(/\s+/);
  return parts.length > 1 ? { firstName: parts.slice(0, -1).join(" "), lastName: parts.at(-1)! } : { lastName: parts[0] || "Customer" };
}

/** Shopify variant ids for Qualead SKUs. */
async function variantsBySku(conn: ShopifyConnection, skus: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(skus.map((s) => s.trim()).filter(Boolean))].slice(0, 50);
  if (!unique.length) return map;
  const query = unique.map((s) => `sku:"${s.replace(/["\\]/g, "")}"`).join(" OR ");
  const data = await shopifyGraphql<{ productVariants: { nodes: { id: string; sku: string | null }[] } }>(
    conn,
    `query ($q: String!) { productVariants(first: 50, query: $q) { nodes { id sku } } }`,
    { q: query },
  );
  for (const v of data.productVariants.nodes) if (v.sku) map.set(v.sku.trim().toLowerCase(), v.id);
  return map;
}

type CreateResult = { orderCreate: { order: { id: string; name: string } | null; userErrors: { field?: string[] | null; message: string }[] } };

/** Creates the Shopify order for a Qualead order (idempotent: skipped once linked). */
export async function pushOrderToShopify(orderId: string, opts: { force?: boolean } = {}): Promise<{ ok: boolean; error?: string }> {
  const db = createAdminClient();
  const { data: order } = await db.from("orders").select("*, order_items(*)").eq("id", orderId).maybeSingle<Order & { order_items: OrderItem[] }>();
  if (!order) return { ok: false, error: "Order not found" };
  if (order.shopify_order_id) return { ok: true };
  const conn = await loadConnection(order.seller_id);
  if (!conn) return { ok: false, error: "Shopify is not connected" };
  if (!conn.export_orders && !opts.force) return { ok: true };

  try {
    const productIds = order.order_items.map((i) => i.product_id).filter((id): id is string => !!id);
    const { data: products } = productIds.length
      ? await db.from("products").select("id, sku").in("id", productIds).returns<Pick<Product, "id" | "sku">[]>()
      : { data: [] as Pick<Product, "id" | "sku">[] };
    const skuOf = new Map((products ?? []).map((p) => [p.id, p.sku]));
    const variants = await variantsBySku(conn, (products ?? []).map((p) => p.sku ?? ""));
    // Personalization collected in the chat (child's name, photo…), named after each field's Shopify property.
    const collected = await shopifyPropertiesFor(db, order.seller_id, order.conversation_id);
    const propsFor = (i: OrderItem) => {
      const props = mergeProperties(i.properties ?? [], collected);
      return props.length ? { properties: props.map((p) => ({ name: p.name, value: p.value })) } : {};
    };
    const currencyCode = conn.shop_currency ?? order.currency;
    const money = (n: number) => ({ shopMoney: { amount: n.toFixed(2), currencyCode } });

    const lineItems = order.order_items.map((i) => {
      const sku = i.product_id ? skuOf.get(i.product_id) : null;
      const variantId = sku ? variants.get(sku.trim().toLowerCase()) : undefined;
      const price = i.unit_price != null ? Number(i.unit_price) : null;
      return variantId
        ? { variantId, quantity: i.quantity, ...(price != null ? { priceSet: money(price) } : {}), ...propsFor(i) }
        : { title: i.product_name, quantity: i.quantity, requiresShipping: true, priceSet: money(price ?? 0), ...(sku ? { sku } : {}), ...propsFor(i) };
    });

    const phone = `+${order.customer_phone}`;
    const appUrl = env.appUrl();
    const input = {
      lineItems,
      phone,
      shippingAddress: { ...splitName(order.customer_name), address1: order.customer_address.slice(0, 255), phone },
      note: [order.note, "Order taken on WhatsApp by the Qualead AI assistant."].filter(Boolean).join("\n"),
      tags: ["Qualead", SOURCE_TAGS[orderChannel(order)], STATUS_TAGS[order.status]],
      financialStatus: "PENDING", // cash on delivery
      sourceIdentifier: order.id,
      ...(appUrl?.startsWith("https://") ? { sourceUrl: `${appUrl}/dashboard/orders/${order.id}` } : {}),
      customAttributes: [
        { key: "Source", value: "WhatsApp" },
        { key: "Qualead order", value: order.id.slice(0, 8).toUpperCase() },
      ],
    };
    const mutation = `mutation ($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
      orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } }
    }`;
    const options = { sendReceipt: false, sendFulfillmentReceipt: false, inventoryBehaviour: "DECREMENT_IGNORING_POLICY" };

    let data = await shopifyGraphql<CreateResult>(conn, mutation, { order: input, options });
    // Shopify rejects some phone numbers (format, or already used by another customer): retry without them.
    if (!data.orderCreate.order && data.orderCreate.userErrors.some((e) => /phone/i.test(`${e.field?.join(".")} ${e.message}`))) {
      const { phone: _p, ...rest } = input;
      void _p;
      data = await shopifyGraphql<CreateResult>(conn, mutation, {
        order: { ...rest, shippingAddress: { ...rest.shippingAddress, phone: undefined }, note: `${rest.note}\nPhone: ${phone}` },
        options,
      });
    }
    const created = data.orderCreate.order;
    if (!created) throw new Error(data.orderCreate.userErrors.map((e) => e.message).join("; ") || "Shopify didn't create the order");

    await db
      .from("orders")
      .update({ shopify_order_id: legacyId(created.id), shopify_order_name: created.name, shopify_synced_at: new Date().toISOString(), shopify_sync_error: null })
      .eq("id", order.id);
    await logSystem(order, `Order created on Shopify: ${created.name}.`);
    return { ok: true };
  } catch (e) {
    const error = errMsg(e).slice(0, 500);
    await db.from("orders").update({ shopify_sync_error: error }).eq("id", order.id);
    await logSystem(order, "Could not create the order on Shopify.", error);
    return { ok: false, error };
  }
}

// ---------------------------------------------------------------------------
// Qualead → Shopify: info collected after the order exists (e.g. the photo sent on WhatsApp).
// ---------------------------------------------------------------------------

/**
 * Writes the collected info onto the conversation's latest Shopify order as order attributes
 * ("Additional details"). Line item properties can't be changed once an order exists.
 */
export async function syncCollectedInfoToShopify(conversationId: string): Promise<void> {
  const db = createAdminClient();
  const { data: order } = await db
    .from("orders")
    .select("id, seller_id, conversation_id, status, shopify_order_id, attributes")
    .eq("conversation_id", conversationId)
    .not("shopify_order_id", "is", null)
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<Pick<Order, "id" | "seller_id" | "conversation_id" | "status" | "shopify_order_id" | "attributes">>();
  if (!order?.shopify_order_id) return;
  const conn = await loadConnection(order.seller_id);
  if (!conn) return;

  const collected = await shopifyPropertiesFor(db, order.seller_id, conversationId);
  if (!collected.length) return;
  const merged: OrderProperty[] = mergeProperties(order.attributes ?? [], collected);
  if (JSON.stringify(merged) === JSON.stringify(order.attributes ?? [])) return;

  try {
    const data = await shopifyGraphql<{ orderUpdate: { userErrors: { message: string }[] } }>(
      conn,
      `mutation ($input: OrderInput!) { orderUpdate(input: $input) { userErrors { message } } }`,
      { input: { id: orderGid(order.shopify_order_id), customAttributes: merged.map((p) => ({ key: p.name, value: p.value })) } },
    );
    if (data.orderUpdate.userErrors.length) throw new Error(data.orderUpdate.userErrors.map((e) => e.message).join("; "));
    await db.from("orders").update({ attributes: merged, shopify_synced_at: new Date().toISOString(), shopify_sync_error: null }).eq("id", order.id);
  } catch (e) {
    await db.from("orders").update({ shopify_sync_error: errMsg(e).slice(0, 500) }).eq("id", order.id);
  }
}
