import "server-only";
import { hashApiKey } from "@/lib/api-key";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Seller } from "@/lib/types";

export function jsonError(status: number, error: string, details?: unknown) {
  return Response.json({ error, ...(details ? { details } : {}) }, { status });
}

/**
 * Resolves the seller from `Authorization: Bearer <key>` or `X-API-Key: <key>`.
 * Returns the seller, or an error Response to return as-is.
 */
export async function requireApiSeller(request: Request): Promise<Seller | Response> {
  const auth = request.headers.get("authorization");
  const key = auth?.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : request.headers.get("x-api-key")?.trim();
  if (!key) return jsonError(401, "Invalid or missing API key");

  const { data: seller } = await createAdminClient()
    .from("sellers")
    .select("*")
    .eq("api_key_hash", hashApiKey(key))
    .maybeSingle<Seller>();
  if (!seller) return jsonError(401, "Invalid or missing API key");
  if (seller.suspended) return jsonError(403, "This store is suspended");
  return seller;
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Public shape of an order returned by the API. */
export const ORDER_API_COLUMNS =
  "id, external_id, source, lead_id, status, status_reason, customer_name, customer_phone, customer_address, note, total, currency, confirmed_at, cancelled_at, created_at, updated_at, items:order_items(product_id, name:product_name, quantity, unit_price)";

export const LEAD_API_COLUMNS =
  "id, external_id, source, status, status_reason, customer_name, customer_phone, product_interest, product_id, notes, order_id, ad_referral, extra, contacted_at, converted_at, created_at, updated_at";
