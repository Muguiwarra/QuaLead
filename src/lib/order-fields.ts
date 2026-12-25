import "server-only";
import { normalizeValue } from "@/lib/collection";
import { env } from "@/lib/env";
import { summarizeItems } from "@/lib/orders";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { CollectionField, ConversationAttribute, OrderProperty } from "@/lib/types";

type Db = ReturnType<typeof createAdminClient>;

/** Order details (not properties) a field can be filled from. */
export const ORDER_DETAIL_KEYS = ["$customer_name", "$phone", "$city", "$address", "$items"] as const;
export const isOrderDetailKey = (k: string | null | undefined) => !!k && k.startsWith("$");

/** "Prénom de l’enfant " and "prénom de l'enfant" are the same property. */
export const normKey = (k: string) => k.normalize("NFC").replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

/** Properties as received from Shopify, without hidden ones (names starting with "_") or empty values. */
export function cleanProperties(raw: unknown): OrderProperty[] {
  if (!Array.isArray(raw)) return [];
  const out: OrderProperty[] = [];
  for (const p of raw as { name?: unknown; key?: unknown; value?: unknown }[]) {
    const name = String(p?.name ?? p?.key ?? "").trim();
    const value = p?.value == null ? "" : String(p.value).trim();
    if (!name || name.startsWith("_") || !value) continue;
    out.push({ name: name.slice(0, 200), value: value.slice(0, 2000) });
  }
  return out;
}

export interface OrderSnapshot {
  customerName: string;
  phone: string;
  city: string;
  address: string;
  items: { product_name: string; quantity: number; properties: OrderProperty[] }[];
  attributes: OrderProperty[];
}

const isUrl = (v: string) => /^https?:\/\/\S+$/i.test(v);

/** Values for the store's info fields found in an order (fields without a Shopify mapping are skipped). */
export function fieldValuesFromOrder(
  fields: CollectionField[],
  order: OrderSnapshot,
): { field: CollectionField; value: string | null; image_url: string | null }[] {
  const out: { field: CollectionField; value: string | null; image_url: string | null }[] = [];
  for (const field of fields) {
    if (!field.shopify_key) continue;
    const key = field.shopify_key;
    let raw = "";
    if (isOrderDetailKey(key)) {
      raw = {
        $customer_name: order.customerName,
        $phone: order.phone,
        $city: order.city,
        $address: order.address,
        $items: summarizeItems(order.items),
      }[key as (typeof ORDER_DETAIL_KEYS)[number]] ?? "";
    } else {
      const wanted = normKey(key);
      const all = [...order.items.flatMap((i) => i.properties), ...order.attributes];
      raw = all.find((p) => normKey(p.name) === wanted && p.value.trim())?.value ?? "";
    }
    raw = raw.trim();
    if (!raw) continue;
    if (field.type === "image") {
      if (isUrl(raw)) out.push({ field, value: null, image_url: raw });
      continue;
    }
    // Values that don't fit the field (e.g. "Français" for a choice "french") are left to the AI, which sees the order.
    const parsed = normalizeValue(field, raw);
    if ("value" in parsed) out.push({ field, value: parsed.value, image_url: null });
  }
  return out;
}

/** Saves values read from a Shopify order as collected info (the newest order wins). */
export async function saveOrderFieldValues(
  db: Db,
  sellerId: string,
  conversationId: string,
  values: ReturnType<typeof fieldValuesFromOrder>,
) {
  if (!values.length) return;
  await db.from("conversation_attributes").upsert(
    values.map((v) => ({
      conversation_id: conversationId,
      seller_id: sellerId,
      field_id: v.field.id,
      value: v.value,
      image_url: v.image_url,
      message_id: null,
      source: "shopify",
    })),
    { onConflict: "conversation_id,field_id" },
  );
}

/**
 * The collected info that should go to Shopify, as name/value pairs named after each field's Shopify property.
 * Photos received on WhatsApp are private: they're linked through Qualead's dashboard (login required).
 */
export async function shopifyPropertiesFor(db: Db, sellerId: string, conversationId: string): Promise<OrderProperty[]> {
  const [{ data: fields }, { data: attrs }] = await Promise.all([
    db.from("collection_fields").select("*").eq("seller_id", sellerId).eq("active", true).not("shopify_key", "is", null).order("position").returns<CollectionField[]>(),
    db.from("conversation_attributes").select("*").eq("conversation_id", conversationId).returns<ConversationAttribute[]>(),
  ]);
  const byField = new Map((attrs ?? []).map((a) => [a.field_id, a]));
  const appUrl = env.appUrl();
  const out: OrderProperty[] = [];
  for (const f of fields ?? []) {
    if (!f.shopify_key || isOrderDetailKey(f.shopify_key)) continue;
    const a = byField.get(f.id);
    if (!a) continue;
    const value =
      f.type === "image"
        ? a.image_url ?? (a.message_id && appUrl ? `${appUrl}/api/media/${a.message_id}` : null)
        : a.value;
    if (value) out.push({ name: f.shopify_key, value: value.slice(0, 2000) });
  }
  return out;
}

/** Overwrites same-named entries of `base` with `updates` (case/apostrophe-insensitive), keeping the rest. */
export function mergeProperties(base: OrderProperty[], updates: OrderProperty[]): OrderProperty[] {
  const result = [...base];
  for (const u of updates) {
    const i = result.findIndex((p) => normKey(p.name) === normKey(u.name));
    if (i >= 0) result[i] = { name: result[i].name, value: u.value };
    else result.push(u);
  }
  return result;
}
