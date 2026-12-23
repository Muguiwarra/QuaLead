import { after, type NextRequest } from "next/server";
import { handleCustomerMessage } from "@/lib/agent";
import { isUuid } from "@/lib/api-auth";
import { decryptSecret } from "@/lib/crypto";
import { ingestInboundMedia } from "@/lib/media";
import { changeOrderStatus, getOrCreateConversation } from "@/lib/order-service";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Order, Seller } from "@/lib/types";
import {
  inboundMessageText,
  markReadWithTyping,
  sellerCreds,
  verifyWebhookSignature,
  type WaInboundMessage,
  type WaStatus,
  type WaWebhookPayload,
} from "@/lib/whatsapp";

// The AI reply (and seller webhooks) run after the 200 response, within this function's lifetime.
export const maxDuration = 120;

type Db = ReturnType<typeof createAdminClient>;

async function loadSeller(sellerId: string) {
  if (!isUuid(sellerId)) return null;
  const { data } = await createAdminClient().from("sellers").select("*").eq("id", sellerId).maybeSingle<Seller>();
  return data;
}

/** Meta's verification handshake, using the seller's own verify token. */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/whatsapp/webhook/[sellerId]">) {
  const seller = await loadSeller((await ctx.params).sellerId);
  const p = request.nextUrl.searchParams;
  if (seller && p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === seller.wa_verify_token) {
    return new Response(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request, ctx: RouteContext<"/api/whatsapp/webhook/[sellerId]">) {
  const seller = await loadSeller((await ctx.params).sellerId);
  if (!seller?.wa_app_secret_enc) return new Response("Unknown seller", { status: 404 });

  const raw = await request.text();
  let appSecret: string;
  try {
    appSecret = decryptSecret(seller.wa_app_secret_enc);
  } catch {
    return new Response("Misconfigured", { status: 500 });
  }
  if (!verifyWebhookSignature(appSecret, raw, request.headers.get("x-hub-signature-256"))) {
    return new Response("Invalid signature", { status: 401 });
  }
  if (seller.suspended) return new Response("ok", { status: 200 });

  let payload: WaWebhookPayload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }

  const db = createAdminClient();
  const toAnswer: { conversationId: string; rowId: string; message: WaInboundMessage }[] = [];

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      const value = change.value;
      if (value.metadata?.phone_number_id !== seller.wa_phone_number_id) continue;

      const names = new Map(value.contacts?.map((c) => [c.wa_id, c.profile?.name]) ?? []);
      for (const status of value.statuses ?? []) {
        await handleStatus(db, seller, status).catch((e) => console.error("[webhook] status", e));
      }
      for (const message of value.messages ?? []) {
        const stored = await storeInbound(db, seller, message, names.get(message.from)).catch((e) => {
          console.error("[webhook] inbound", e);
          return null;
        });
        if (stored) toAnswer.push({ ...stored, message });
      }
    }
  }

  if (toAnswer.length) {
    after(async () => {
      const creds = sellerCreds(seller);
      await Promise.allSettled(
        toAnswer.map(async ({ conversationId, rowId, message }) => {
          await markReadWithTyping(creds, message.id);
          // Save voice notes / photos first (Meta's download links expire), so the AI can hear/see them.
          await ingestInboundMedia(db, seller, rowId, conversationId, message);
          await handleCustomerMessage(conversationId, rowId);
        }),
      );
    });
  }
  return new Response("ok", { status: 200 });
}

async function storeInbound(db: Db, seller: Seller, message: WaInboundMessage, profileName?: string) {
  if (message.type === "reaction" || message.type === "system" || message.type === "unsupported") return null;

  const conversation = await getOrCreateConversation(db, seller.id, message.from, profileName);
  const isNewConversation = !conversation.last_message_at;

  // Is this a new prospect? (came from an ad, or an unknown number writing to the store)
  const [{ data: openLead }, { count: orderCount }] = await Promise.all([
    db
      .from("leads")
      .select("id, ad_referral")
      .eq("conversation_id", conversation.id)
      .in("status", ["new", "contacted", "in_conversation", "failed"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db.from("orders").select("id", { count: "exact", head: true }).eq("conversation_id", conversation.id),
  ]);

  let leadId: string | null = openLead?.id ?? null;
  if (!openLead && (message.referral || !orderCount)) {
    const { data: lead } = await db
      .from("leads")
      .insert({
        seller_id: seller.id,
        conversation_id: conversation.id,
        customer_name: profileName ?? conversation.customer_name,
        customer_phone: message.from,
        source: message.referral ? "whatsapp_ad" : "whatsapp_inbound",
        product_interest: message.referral?.headline ?? null,
        ad_referral: message.referral ?? null,
        status: "in_conversation",
      })
      .select("id")
      .single();
    leadId = lead?.id ?? null;
  } else if (openLead && message.referral && !openLead.ad_referral) {
    await db.from("leads").update({ ad_referral: message.referral, source: "whatsapp_ad" }).eq("id", openLead.id);
  }

  const sentAt = new Date(Number(message.timestamp) * 1000 || Date.now()).toISOString();
  const { data: rows, error } = await db
    .from("messages")
    .upsert(
      {
        conversation_id: conversation.id,
        seller_id: seller.id,
        lead_id: leadId,
        direction: "inbound",
        sender: "customer",
        body: inboundMessageText(message) || "[empty message]",
        wa_message_id: message.id,
        created_at: sentAt,
      },
      { onConflict: "wa_message_id", ignoreDuplicates: true },
    )
    .select("id");
  if (error) throw error;
  if (!rows?.length) return null; // duplicate delivery from Meta

  await db
    .from("conversations")
    .update({
      last_customer_message_at: sentAt,
      last_message_at: sentAt,
      // New chats are left to the store when it turned off AI for inbound conversations.
      ...(isNewConversation && !seller.ai_handle_inbound ? { ai_paused: true, needs_attention: true, attention_reason: "New conversation" } : {}),
    })
    .eq("id", conversation.id);

  return { conversationId: conversation.id, rowId: rows[0].id as string };
}

const STATUS_RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };

async function handleStatus(db: Db, seller: Seller, status: WaStatus) {
  const { data: msg } = await db
    .from("messages")
    .select("id, conversation_id, order_id, lead_id, sender, wa_status")
    .eq("wa_message_id", status.id)
    .eq("seller_id", seller.id)
    .maybeSingle();
  if (!msg) return;
  if ((STATUS_RANK[status.status] ?? 0) <= (STATUS_RANK[msg.wa_status ?? ""] ?? 0)) return;

  const err = status.errors?.[0];
  const error = err ? `${err.code} ${err.title}${err.error_data?.details ? `: ${err.error_data.details}` : ""}` : null;
  await db.from("messages").update({ wa_status: status.status, error }).eq("id", msg.id);
  if (status.status !== "failed") return;

  const reason = `Message not delivered: ${error ?? "unknown error"}`;
  if (msg.sender === "system" && msg.order_id) {
    const { data: order } = await db.from("orders").select("id, seller_id, status").eq("id", msg.order_id).single<Pick<Order, "id" | "seller_id" | "status">>();
    if (order) await changeOrderStatus(db, order, "failed", reason);
  } else if (msg.sender === "system" && msg.lead_id) {
    await db.from("leads").update({ status: "failed", status_reason: reason }).eq("id", msg.lead_id);
  } else {
    await db.from("conversations").update({ needs_attention: true, attention_reason: reason }).eq("id", msg.conversation_id);
  }
}
