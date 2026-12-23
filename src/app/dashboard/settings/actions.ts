"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { generateApiKey } from "@/lib/api-key";
import { encryptSecret } from "@/lib/crypto";
import { fmt } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { getCurrentSeller } from "@/lib/seller";
import { deliverOrderEvent, type OrderEvent } from "@/lib/seller-webhook";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertPublicHttpsUrl } from "@/lib/url-safety";
import type { Seller } from "@/lib/types";
import { checkConnection, sellerCreds, type ConnectionCheck } from "@/lib/whatsapp";

const PATH = "/dashboard/settings";
const db = () => createAdminClient();
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- Store & AI + templates ----------
export type SettingsState = { error?: string; ok?: boolean } | undefined;

const templateName = z
  .string()
  .trim()
  .min(1, "templateName")
  .regex(/^[a-z0-9_]+$/, "templateName");
const templateLang = z.string().trim().min(2, "templateLang").max(10);

const settingsSchema = z.object({
  store_name: z.string().trim().min(1, "storeNameRequired").max(200),
  store_description: z.string().trim().max(20_000),
  agent_instructions: z.string().trim().max(10_000),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "currency"),
  default_country_code: z.string().trim().transform((v) => v.replace(/\D/g, "") || null),
  ai_handle_inbound: z.preprocess((v) => v === "on", z.boolean()),
  wa_order_template_name: templateName,
  wa_order_template_language: templateLang,
  wa_lead_template_name: templateName,
  wa_lead_template_language: templateLang,
});

export async function saveSettings(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { t } = await getI18n();
  const parsed = settingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: (t.errors as Record<string, string>)[parsed.error.issues[0]?.message ?? ""] ?? t.errors.invalid };
  }
  const { seller } = await getCurrentSeller();
  const { error } = await db().from("sellers").update(parsed.data).eq("id", seller.id);
  if (error) return { error: error.message };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

// ---------- WhatsApp connection ----------
export type WhatsAppState = { error?: string; check?: ConnectionCheck } | undefined;

export async function saveWhatsApp(_prev: WhatsAppState, formData: FormData): Promise<WhatsAppState> {
  const [{ seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const phoneNumberId = String(formData.get("wa_phone_number_id") ?? "").replace(/\D/g, "");
  const wabaId = String(formData.get("wa_business_account_id") ?? "").replace(/\D/g, "");
  const token = String(formData.get("wa_access_token") ?? "").trim();
  const appSecret = String(formData.get("wa_app_secret") ?? "").trim();

  if (!phoneNumberId) return { error: t.errors.phoneNumberId };
  if (!wabaId) return { error: t.errors.wabaId };
  if (!token && !seller.wa_access_token_enc) return { error: t.errors.accessToken };
  if (!appSecret && !seller.wa_app_secret_enc) return { error: t.errors.appSecret };

  const patch: Record<string, unknown> = {
    wa_phone_number_id: phoneNumberId,
    wa_business_account_id: wabaId,
    ...(token ? { wa_access_token_enc: encryptSecret(token) } : {}),
    ...(appSecret ? { wa_app_secret_enc: encryptSecret(appSecret) } : {}),
  };
  const { error } = await db().from("sellers").update(patch).eq("id", seller.id);
  if (error) {
    return { error: error.code === "23505" ? t.errors.phoneTaken : error.message };
  }
  return testWhatsApp();
}

export async function testWhatsApp(): Promise<WhatsAppState> {
  const [{ seller: before }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  // Reload: getCurrentSeller is cached per request and may predate saveWhatsApp's update.
  const { data: seller } = await db().from("sellers").select("*").eq("id", before.id).single<Seller>();
  if (!seller) return { error: t.errors.storeNotFound };
  try {
    const check = await checkConnection(sellerCreds(seller), [seller.wa_order_template_name, seller.wa_lead_template_name]);
    await db()
      .from("sellers")
      .update({
        wa_display_phone_number: check.displayPhoneNumber,
        wa_verified_name: check.verifiedName,
        wa_connected_at: new Date().toISOString(),
      })
      .eq("id", seller.id);
    revalidatePath("/dashboard", "layout");
    return { check };
  } catch (e) {
    await db().from("sellers").update({ wa_connected_at: null }).eq("id", seller.id);
    revalidatePath("/dashboard", "layout");
    return { error: fmt(t.errors.connectionFailed, { error: msg(e) }) };
  }
}

// ---------- API key ----------
export type ApiKeyState = { key?: string; error?: string } | undefined;

export async function rotateApiKey(): Promise<ApiKeyState> {
  const { seller } = await getCurrentSeller();
  const { key, hash, prefix } = generateApiKey();
  const { error } = await db()
    .from("sellers")
    .update({ api_key_hash: hash, api_key_prefix: prefix, api_key_created_at: new Date().toISOString() })
    .eq("id", seller.id);
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { key };
}

// ---------- Status webhook ----------
export type WebhookState = { error?: string; ok?: string } | undefined;

export async function saveStatusWebhook(_prev: WebhookState, formData: FormData): Promise<WebhookState> {
  const [{ seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const raw = String(formData.get("status_webhook_url") ?? "").trim();
  if (raw) {
    try {
      await assertPublicHttpsUrl(raw);
    } catch (e) {
      return { error: msg(e) };
    }
  }
  const { error } = await db().from("sellers").update({ status_webhook_url: raw || null }).eq("id", seller.id);
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { ok: raw ? t.errors.hookSaved : t.errors.hookDisabled };
}

export async function sendTestWebhook(): Promise<WebhookState> {
  const [{ supabase, seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const { data: last } = await supabase.from("orders").select("id").eq("seller_id", seller.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const res = await deliverOrderEvent(seller.id, "test", last?.id ?? null);
  revalidatePath(PATH);
  return res.ok ? { ok: fmt(t.errors.hookDelivered, { status: res.status ?? "" }) } : { error: fmt(t.errors.hookFailed, { error: res.error ?? "" }) };
}

export async function regenerateWebhookSecret() {
  const { seller } = await getCurrentSeller();
  const { randomBytes } = await import("node:crypto");
  await db().from("sellers").update({ status_webhook_secret: `whsec_${randomBytes(32).toString("hex")}` }).eq("id", seller.id);
  revalidatePath(PATH);
}

export async function redeliver(deliveryId: string) {
  const { supabase, seller } = await getCurrentSeller();
  const { data: d } = await supabase.from("webhook_deliveries").select("*").eq("id", deliveryId).single();
  if (!d || d.seller_id !== seller.id) throw new Error("Delivery not found");
  await deliverOrderEvent(seller.id, d.event as OrderEvent, d.order_id, {}, d.id);
  revalidatePath(PATH);
}
