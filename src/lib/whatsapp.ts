import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { decryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import type { TemplateComponent } from "@/lib/templates";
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

/** Template message (the only kind allowed outside the 24h window). Build `components` with buildSendComponents. */
export function sendTemplateMessage(
  creds: WaCreds,
  p: { to: string; name: string; language: string; components: Record<string, unknown>[] },
) {
  return sendMessage(creds, {
    recipient_type: "individual",
    to: p.to,
    type: "template",
    template: { name: p.name, language: { code: p.language }, components: p.components },
  });
}

/** True when `id` is a WhatsApp Business Account (only those have templates). */
export async function isWabaId(creds: WaCreds, id: string): Promise<boolean> {
  try {
    await graph(creds, "GET", `${encodeURIComponent(id)}?fields=id,message_template_namespace`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds the WhatsApp Business Account that owns the seller's phone number: from the accounts the token was
 * granted (debug_token scopes), and from the configured id in case it's the Business portfolio ID.
 */
export async function findWabaForPhone(creds: WaCreds): Promise<string | null> {
  const candidates = new Set<string>();
  try {
    const d = await graph<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(
      creds,
      "GET",
      `debug_token?input_token=${encodeURIComponent(creds.accessToken)}`,
    );
    for (const g of d.data?.granular_scopes ?? []) {
      if (g.scope.startsWith("whatsapp_business")) for (const id of g.target_ids ?? []) candidates.add(id);
    }
  } catch {
    // not fatal: try the business portfolio below
  }
  if (creds.businessAccountId) {
    for (const edge of ["owned_whatsapp_business_accounts", "client_whatsapp_business_accounts"]) {
      try {
        const r = await graph<{ data?: { id: string }[] }>(creds, "GET", `${creds.businessAccountId}/${edge}?fields=id&limit=100`);
        for (const w of r.data ?? []) candidates.add(w.id);
      } catch {
        // the configured id isn't a business portfolio
      }
    }
  }
  for (const waba of candidates) {
    try {
      const r = await graph<{ data?: { id: string }[] }>(creds, "GET", `${waba}/phone_numbers?fields=id&limit=100`);
      if (r.data?.some((p) => p.id === creds.phoneNumberId)) return waba;
    } catch {
      // no access to this account
    }
  }
  return null;
}

function requireWaba(creds: WaCreds): string {
  if (!creds.businessAccountId) throw new WhatsAppError("Add your WhatsApp Business Account ID in Settings → WhatsApp.");
  return creds.businessAccountId;
}

export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category?: string;
  parameter_format?: string;
  components?: TemplateComponent[];
  rejected_reason?: string;
}

/** Every template of the seller's WhatsApp Business Account (all pages). */
export async function listTemplates(creds: WaCreds): Promise<MetaTemplate[]> {
  const waba = requireWaba(creds);
  const out: MetaTemplate[] = [];
  let path: string | null =
    `${waba}/message_templates?fields=id,name,language,status,category,parameter_format,components,rejected_reason&limit=100`;
  for (let page = 0; path && page < 20; page++) {
    const res: { data?: MetaTemplate[]; paging?: { next?: string; cursors?: { after?: string } } } = await graph(creds, "GET", path);
    out.push(...(res.data ?? []));
    const after = res.paging?.next ? res.paging.cursors?.after : undefined;
    path = after
      ? `${waba}/message_templates?fields=id,name,language,status,category,parameter_format,components,rejected_reason&limit=100&after=${encodeURIComponent(after)}`
      : null;
  }
  return out;
}

/** Submits a new template for Meta's review. */
export function createTemplate(
  creds: WaCreds,
  body: { name: string; language: string; category: string; parameter_format: "positional" | "named"; components: Record<string, unknown>[] },
) {
  return graph<{ id: string; status: string; category: string }>(creds, "POST", `${requireWaba(creds)}/message_templates`, body);
}

/**
 * Uploads a sample header file with Meta's Resumable Upload API and returns its handle
 * (required in `example.header_handle` when creating a template with an image/video/document header).
 */
export async function uploadTemplateSample(creds: WaCreds, bytes: Uint8Array, mimeType: string, filename: string): Promise<string> {
  const app = await graph<{ id: string }>(creds, "GET", "app");
  const session = await graph<{ id: string }>(
    creds,
    "POST",
    `${app.id}/uploads?file_name=${encodeURIComponent(filename)}&file_length=${bytes.byteLength}&file_type=${encodeURIComponent(mimeType)}`,
  );
  const res = await fetch(`https://graph.facebook.com/${env.whatsappGraphVersion()}/${session.id}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${creds.accessToken}`, file_offset: "0", "Content-Type": "application/octet-stream" },
    body: bytes as BodyInit,
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.h) throw new WhatsAppError(json?.error?.message ?? `Sample upload failed (HTTP ${res.status})`, json?.error?.code);
  return json.h as string;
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

/** Audio by WhatsApp media id. `voice: true` + OGG/Opus shows it as a voice note bubble. */
export function sendAudioMessage(creds: WaCreds, to: string, mediaId: string, voice = true) {
  return sendMessage(creds, {
    recipient_type: "individual",
    to,
    type: "audio",
    audio: { id: mediaId, ...(voice ? { voice: true } : {}) },
  });
}

/** Uploads a file to WhatsApp and returns its media id (valid ~30 days). */
export async function uploadMedia(creds: WaCreds, bytes: Uint8Array, mimeType: string, filename: string): Promise<string> {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimeType);
  form.append("file", new Blob([bytes as BlobPart], { type: mimeType }), filename);
  const res = await fetch(`https://graph.facebook.com/${env.whatsappGraphVersion()}/${creds.phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${creds.accessToken}` },
    body: form,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.id) throw new WhatsAppError(json?.error?.message ?? `Media upload failed (HTTP ${res.status})`, json?.error?.code);
  return json.id as string;
}

/** Matches the conversation-media bucket limit. */
export const MAX_INBOUND_MEDIA_BYTES = 50 * 1024 * 1024;

/** Downloads a received media file. Meta's download URL expires after ~5 minutes, so call this right away. */
export async function downloadMedia(creds: WaCreds, mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const info = await graph<{ url: string; mime_type: string; file_size?: number }>(creds, "GET", mediaId);
  if (info.file_size && info.file_size > MAX_INBOUND_MEDIA_BYTES) {
    throw new WhatsAppError(`File too large to save (${Math.round(info.file_size / 1048576)} MB, max 50 MB)`);
  }
  const res = await fetch(info.url, {
    headers: { Authorization: `Bearer ${creds.accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new WhatsAppError(`Media download failed (HTTP ${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_INBOUND_MEDIA_BYTES) throw new WhatsAppError("Media file is too large");
  return { bytes, mimeType: info.mime_type.split(";")[0].trim() };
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
  /** Template names that were checked, and what was found for them. */
  requested: string[];
  /** Why templates couldn't be read (wrong account ID, missing permission…). */
  templatesError?: string;
  /** Set when the WhatsApp Business Account ID was wrong and replaced with this one. */
  wabaFixed?: string;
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
  let templatesError: string | undefined;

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
      } catch (e) {
        // Needs a real WhatsApp Business Account ID and the whatsapp_business_management permission.
        templatesError = e instanceof Error ? e.message : String(e);
        break;
      }
    }
  }

  return {
    displayPhoneNumber: phone.display_phone_number,
    verifiedName: phone.verified_name,
    qualityRating: phone.quality_rating,
    subscribed,
    subscribeError,
    requested: [...new Set(templateNames)],
    templatesError,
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
  image?: { id: string; mime_type?: string; caption?: string };
  audio?: { id: string; mime_type?: string; voice?: boolean };
  video?: { id: string; mime_type?: string; caption?: string };
  document?: { id: string; mime_type?: string; caption?: string; filename?: string };
  sticker?: { id: string; mime_type?: string; animated?: boolean };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string; wa_id?: string }[] }[];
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
      if (!l) return "[Location]";
      const label = [l.name, l.address].filter(Boolean).join(", ");
      return `[Location${label ? `: ${label}` : ""} — https://maps.google.com/?q=${l.latitude},${l.longitude}]`;
    }
    case "contacts":
      return `[Shared contact: ${(m.contacts ?? [])
        .map((c) => [c.name?.formatted_name, ...(c.phones ?? []).map((p) => p.phone ?? p.wa_id)].filter(Boolean).join(" "))
        .join("; ") || "unknown"}]`;
    case "image":
      return m.image?.caption || "[Photo]";
    case "video":
      return m.video?.caption || "[Video]";
    case "document":
      return m.document?.caption || `[Document${m.document?.filename ? `: ${m.document.filename}` : ""}]`;
    case "audio":
      return "[Voice note]";
    case "sticker":
      return "[Sticker]";
    default:
      return `[Unsupported ${m.type} message]`;
  }
}

/** The downloadable attachment of a message, if any. */
export function inboundAttachment(m: WaInboundMessage): { kind: "audio" | "image" | "video" | "document" | "sticker"; mediaId: string; filename?: string; caption?: string } | null {
  if (m.type === "audio" && m.audio?.id) return { kind: "audio", mediaId: m.audio.id };
  if (m.type === "image" && m.image?.id) return { kind: "image", mediaId: m.image.id, caption: m.image.caption };
  if (m.type === "video" && m.video?.id) return { kind: "video", mediaId: m.video.id, caption: m.video.caption };
  if (m.type === "document" && m.document?.id) {
    return { kind: "document", mediaId: m.document.id, filename: m.document.filename, caption: m.document.caption };
  }
  if (m.type === "sticker" && m.sticker?.id) return { kind: "sticker", mediaId: m.sticker.id };
  return null;
}
