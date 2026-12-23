import "server-only";
import { GoogleGenAI } from "@google/genai";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import type { MediaType, Seller } from "@/lib/types";
import { downloadMedia, inboundAttachment, sellerCreds, type WaInboundMessage } from "@/lib/whatsapp";

export const CONVERSATION_MEDIA_BUCKET = "conversation-media";

type Db = ReturnType<typeof createAdminClient>;

const EXT: Record<string, string> = {
  "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/amr": "amr",
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/3gpp": "3gp",
  "application/pdf": "pdf", "text/plain": "txt", "text/csv": "csv",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

/** Formats Gemini can read directly (inline). Others are saved but only described by name. */
export function geminiReadable(mime: string | null | undefined): boolean {
  if (!mime) return false;
  return (
    /^image\/(jpeg|png|webp|heic|heif)$/.test(mime) ||
    /^audio\/(ogg|mpeg|mp3|mp4|aac|wav|x-wav|flac|aiff|amr)$/.test(mime) ||
    /^video\/(mp4|3gpp|mpeg|quicktime|webm)$/.test(mime) ||
    /^(application\/pdf|text\/plain|text\/csv|text\/html|text\/markdown)$/.test(mime)
  );
}

/** Gemini accepts up to ~20 MB of inline data per request. */
const MAX_ANALYZE_BYTES = 18 * 1024 * 1024;

export async function storeConversationMedia(db: Db, path: string, bytes: Uint8Array, mimeType: string) {
  const { error } = await db.storage
    .from(CONVERSATION_MEDIA_BUCKET)
    .upload(path, bytes, { contentType: mimeType, upsert: true, cacheControl: "3600" });
  if (error) throw new Error(`Storage upload failed: ${error.message}`);
}

export async function loadConversationMedia(db: Db, path: string): Promise<Uint8Array | null> {
  const { data, error } = await db.storage.from(CONVERSATION_MEDIA_BUCKET).download(path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

const safeName = (name: string) => name.replace(/[^\w.\- ]+/g, "_").slice(-80);

/**
 * Downloads any attachment a customer sends (voice note, audio, photo, video, document, sticker),
 * saves it privately, and stores a transcript / description / summary for the history.
 * Failures are recorded on the message; the conversation still goes on.
 */
export async function ingestInboundMedia(
  db: Db,
  seller: Seller,
  rowId: string,
  conversationId: string,
  message: WaInboundMessage,
): Promise<void> {
  const att = inboundAttachment(message);
  if (!att) return;
  await db.from("messages").update({ media_type: att.kind, media_filename: att.filename ?? null }).eq("id", rowId);

  try {
    const { bytes, mimeType } = await downloadMedia(sellerCreds(seller), att.mediaId);
    const ext = EXT[mimeType] ?? att.filename?.split(".").pop()?.toLowerCase()?.replace(/[^a-z0-9]/g, "") ?? "bin";
    const path = `${seller.id}/${conversationId}/${safeName(message.id)}.${ext}`;
    await storeConversationMedia(db, path, bytes, mimeType);
    await db
      .from("messages")
      .update({ media_path: path, media_mime: mimeType, media_size: bytes.byteLength })
      .eq("id", rowId);

    const transcript =
      geminiReadable(mimeType) && bytes.byteLength <= MAX_ANALYZE_BYTES
        ? await analyzeMedia(att.kind, bytes, mimeType, att.caption, att.filename).catch((e) => {
            console.warn("[media] analysis failed", e);
            return null;
          })
        : null;
    if (transcript) await db.from("messages").update({ transcript }).eq("id", rowId);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[media] ingest failed for ${message.id}:`, error);
    await db.from("messages").update({ error: `Attachment not saved: ${error}` }).eq("id", rowId);
  }
}

const INSTRUCTIONS: Record<MediaType, string> = {
  audio:
    "Transcribe this WhatsApp voice note / audio verbatim, in the language and script actually spoken (Moroccan Darija is common: write Darija in Arabic script). Output only the transcript. If it is silent or unintelligible, output: (inaudible)",
  image:
    "Describe this photo a customer sent to an online shop in 1-2 short factual sentences in English: the product or item visible, colors, any readable text, ads, prices or order details. Output only the description.",
  sticker: "Describe this WhatsApp sticker in a few words in English (the emotion or message it conveys). Output only the description.",
  video:
    "Describe this video a customer sent to an online shop in 2-3 factual sentences in English (what is shown, any product, any problem visible), then transcribe anything said, in the spoken language and script (Darija in Arabic script). Format: 'Shows: … Speech: …'. Output only that.",
  document:
    "Summarize this document a customer sent to an online shop in up to 5 short factual lines in English: what kind of document it is and the key details (names, products, quantities, prices, addresses, dates, references). Output only the summary.",
};

async function analyzeMedia(kind: MediaType, bytes: Uint8Array, mimeType: string, caption?: string, filename?: string) {
  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey() });
  const context = [caption && `Caption: "${caption}".`, filename && `File name: "${filename}".`].filter(Boolean).join(" ");
  const res = await ai.models.generateContent({
    model: env.geminiFastModel(),
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType, data: Buffer.from(bytes).toString("base64") } },
          { text: `${INSTRUCTIONS[kind]}${context ? `\n${context}` : ""}` },
        ],
      },
    ],
  });
  const text = (res.text ?? "").trim();
  return text ? text.slice(0, 4000) : null;
}
