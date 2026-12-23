import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { decryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import type { AdReferral, Seller } from "@/lib/types";

export class WhatsAppError extends Error {
  constructor(message: string, public readonly code?: number) {
    super(message);
    this.name = "WhatsAppError";
  }
}

/** A seller's own WhatsApp Cloud API credentials (messages are billed to their Meta account). */
export interface WaCreds {
  phoneNumberId: string;
  accessToken: string;
  businessAccountId: string | null;
}

export function sellerCreds(seller: Seller): WaCreds {
  if (!seller.wa_phone_number_id || !seller.wa_access_token_enc) {
    throw new WhatsAppError("WhatsApp is not connected for this store (Settings → WhatsApp).");
  }
  return {
    phoneNumberId: seller.wa_phone_number_id,
    accessToken: decryptSecret(seller.wa_access_token_enc),
    businessAccountId: seller.wa_business_account_id,
  };
}

async function graph<T = Record<string, unknown>>(
  creds: Pick<WaCreds, "accessToken">,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`https://graph.facebook.com/${env.whatsappGraphVersion()}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${creds.accessToken}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = json?.error ?? {};
    const detail = err?.error_data?.details ? ` (${err.error_data.details})` : "";
    throw new WhatsAppError(`${err.message ?? `HTTP ${res.status}`}${detail}`, err.code);
  }
  return json as T;
}

const sendMessage = (creds: WaCreds, body: Record<string, unknown>) =>
  graph<{ messages?: { id: string }[] }>(creds, "POST", `${creds.phoneNumberId}/messages`, {
    messaging_product: "whatsapp",
    ...body,
  }).then((json) => {
    const id = json.messages?.[0]?.id;
    if (!id) throw new WhatsAppError("WhatsApp did not return a message id");
    return id;
  });

/** Template parameters can't contain newlines, tabs or 4+ consecutive spaces. */
export function sanitizeTemplateParam(value: string, maxLength = 900): string {
  const clean = value.replace(/[\n\r\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  return clean.length > maxLength ? `${clean.slice(0, maxLength - 1)}…` : clean || "-";
}

export function sendTemplateMessage(
  creds: WaCreds,
  p: { to: string; templateName: string; languageCode: string; bodyParameters: string[] },
) {
  return sendMessage(creds, {
    recipient_type: "individual",
    to: p.to,
    type: "template",
    template: {
      name: p.templateName,
      language: { code: p.languageCode },
      components: p.bodyParameters.length
        ? [{ type: "body", parameters: p.bodyParameters.map((text) => ({ type: "text", text: sanitizeTemplateParam(text) })) }]
        : [],
    },
  });
}

/** Free-form text: only allowed within 24h of the customer's last message. */
export function sendTextMessage(creds: WaCreds, to: string, body: string) {
  return sendMessage(creds, {
    recipient_type: "individual",
    to,
    type: "text",
    text: { body: body.slice(0, 4096), preview_url: false },
  });
}

/** Image by public URL (JPEG/PNG, ≤5MB). Only within the 24h window, like text. */
export function sendImageMessage(creds: WaCreds, to: string, link: string, caption?: string) {
  return sendMessage(creds, {
    recipient_type: "individual",
    to,
    type: "image",
    image: { link, ...(caption ? { caption: caption.slice(0, 1024) } : {}) },
  });
}

/** Marks the message read and shows "typing…" while the AI works. Best effort. */
export async function markReadWithTyping(creds: WaCreds, messageId: string) {
  try {
    await graph(creds, "POST", `${creds.phoneNumberId}/messages`, {
      messaging_product: "whatsapp",
      status: "read",
      message_id: messageId,
      typing_indicator: { type: "text" },
    });
  } catch (e) {
    console.warn("[whatsapp] mark-as-read failed", e);
  }
}

export interface ConnectionCheck {
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating?: string;
  subscribed: boolean;
  subscribeError?: string;
  templates: { name: string; status: string; language: string; bodyParams: number }[];
}

/** Verifies credentials, subscribes the WABA to the app's webhooks, and lists the two templates' status. */
export async function checkConnection(
  creds: WaCreds,
  templateNames: string[],
): Promise<ConnectionCheck> {
  const phone = await graph<{ display_phone_number: string; verified_name: string; quality_rating?: string }>(
    creds,
    "GET",
    `${creds.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`,
  );

  let subscribed = false;
  let subscribeError: string | undefined;
  const templates: ConnectionCheck["templates"] = [];

  if (creds.businessAccountId) {
    try {
      await graph(creds, "POST", `${creds.businessAccountId}/subscribed_apps`);
      subscribed = true;
    } catch (e) {
      subscribeError = e instanceof Error ? e.message : String(e);
    }
    for (const name of new Set(templateNames)) {
      try {
        const res = await graph<{ data: { name: string; status: string; language: string; components?: { type: string; text?: string }[] }[] }>(
          creds,
          "GET",
          `${creds.businessAccountId}/message_templates?name=${encodeURIComponent(name)}&fields=name,status,language,components`,
        );
        for (const t of res.data ?? []) {
          if (t.name !== name) continue;
          const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
          templates.push({
            name: t.name,
            status: t.status,
            language: t.language,
            bodyParams: new Set(body.match(/\{\{\s*\w+\s*\}\}/g) ?? []).size,
          });
        }
      } catch {
        // listing templates needs whatsapp_business_management; not fatal
      }
    }
  }

  return {
    displayPhoneNumber: phone.display_phone_number,
    verifiedName: phone.verified_name,
    qualityRating: phone.quality_rating,
    subscribed,
    subscribeError,
    templates,
  };
}

export function verifyWebhookSignature(appSecret: string, rawBody: string, signatureHeader: string | null) {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const received = Buffer.from(signatureHeader.slice(7), "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

// ---- Webhook payload types (subset) ----
export interface WaInboundMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  button?: { text: string; payload?: string };
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  image?: { caption?: string };
  video?: { caption?: string };
  document?: { caption?: string; filename?: string };
  /** Present when the chat was started from a click-to-WhatsApp ad. */
  referral?: AdReferral;
}

export interface WaStatus {
  id: string;
  status: string;
  recipient_id: string;
  errors?: { code: number; title: string; error_data?: { details?: string } }[];
}

export interface WaWebhookPayload {
  object?: string;
  entry?: {
    id: string;
    changes?: {
      field: string;
      value: {
        metadata?: { phone_number_id: string; display_phone_number: string };
        contacts?: { wa_id: string; profile?: { name?: string } }[];
        messages?: WaInboundMessage[];
        statuses?: WaStatus[];
      };
    }[];
  }[];
}

export function inboundMessageText(m: WaInboundMessage): string {
  switch (m.type) {
    case "text":
      return m.text?.body ?? "";
    case "button":
      return m.button?.text ?? m.button?.payload ?? "";
    case "interactive":
      return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
    case "location": {
      const l = m.location;
      if (!l) return "[Customer shared a location]";
      const label = [l.name, l.address].filter(Boolean).join(", ");
      return `[Customer shared a location${label ? `: ${label}` : ""} — https://maps.google.com/?q=${l.latitude},${l.longitude}]`;
    }
    case "image":
    case "video":
    case "document": {
      const caption = m[m.type]?.caption;
      return `[Customer sent a ${m.type}${caption ? ` with caption: "${caption}"` : ""}]`;
    }
    case "audio":
      return "[Customer sent a voice message]";
    case "sticker":
      return "[Customer sent a sticker]";
    default:
      return `[Customer sent an unsupported ${m.type} message]`;
  }
}
