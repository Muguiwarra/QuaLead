import { after } from "next/server";
import { z } from "zod";
import { jsonError, requireApiSeller } from "@/lib/api-auth";
import { getOrCreateConversation } from "@/lib/order-service";
import { resolveItems } from "@/lib/orders";
import { sendLeadIntro } from "@/lib/outreach";
import { normalizePhone } from "@/lib/phone";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Lead, Product } from "@/lib/types";

export const maxDuration = 60;

const leadSchema = z.object({
  external_id: z.coerce.string().trim().min(1).max(200).optional(),
  customer_name: z.string().trim().max(200).optional(),
  customer_phone: z.coerce.string().trim().min(5).max(40),
  /** Product name or SKU from the catalog, or free text ("red sneakers size 42"). */
  product: z.string().trim().max(300).optional(),
  /** Anything else (campaign, notes…) passed to the AI as context. */
  extra: z.record(z.string(), z.unknown()).optional(),
});

/** POST /api/v1/leads — the seller pushes a prospect; the AI contacts and qualifies them. */
export async function POST(request: Request) {
  const seller = await requireApiSeller(request);
  if (seller instanceof Response) return seller;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Body must be valid JSON");
  }
  const parsed = leadSchema.safeParse(body);
  if (!parsed.success) return jsonError(422, "Invalid lead", z.flattenError(parsed.error).fieldErrors);
  const input = parsed.data;
  if (input.extra && JSON.stringify(input.extra).length > 5000) return jsonError(422, "extra is too large (max 5KB)");

  const phone = normalizePhone(input.customer_phone, seller.default_country_code);
  if (!phone) return jsonError(422, "Invalid customer_phone");

  const db = createAdminClient();
  if (input.external_id) {
    const { data: existing } = await db
      .from("leads")
      .select("id, status")
      .eq("seller_id", seller.id)
      .eq("external_id", input.external_id)
      .maybeSingle();
    if (existing) return Response.json({ lead_id: existing.id, status: existing.status, duplicate: true });
  }

  let productId: string | null = null;
  if (input.product) {
    const { data: products } = await db.from("products").select("*").eq("seller_id", seller.id).returns<Product[]>();
    productId = resolveItems(products ?? [], [{ name: input.product, quantity: 1 }]).lines[0]?.product_id ?? null;
  }

  const conversation = await getOrCreateConversation(db, seller.id, phone, input.customer_name);
  const { data: lead, error } = await db
    .from("leads")
    .insert({
      seller_id: seller.id,
      conversation_id: conversation.id,
      external_id: input.external_id ?? null,
      customer_name: input.customer_name || null,
      customer_phone: phone,
      product_interest: input.product ?? null,
      product_id: productId,
      source: "api",
      extra: input.extra ?? null,
    })
    .select("*")
    .single<Lead>();
  if (error || !lead) {
    if (error?.code === "23505") return jsonError(409, "A lead with this external_id already exists");
    console.error("[api/leads] insert failed", error);
    return jsonError(500, "Could not save the lead");
  }

  // The prospect may already be chatting with the AI: no template needed then.
  const windowOpen =
    conversation.last_customer_message_at &&
    Date.now() - new Date(conversation.last_customer_message_at).getTime() < 23 * 3600 * 1000;
  if (!windowOpen) after(() => sendLeadIntro(lead.id));

  return Response.json(
    {
      lead_id: lead.id,
      status: lead.status,
      customer_phone: phone,
      matched_product_id: productId,
      warnings: input.product && !productId ? [`"${input.product}" is not in your catalog; the AI will treat it as free text.`] : [],
    },
    { status: 201 },
  );
}
