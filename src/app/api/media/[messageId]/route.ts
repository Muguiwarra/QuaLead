import { isUuid } from "@/lib/api-auth";
import { loadConversationMedia } from "@/lib/media";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Streams a saved voice note / photo to the logged-in seller who owns the conversation.
 * The message is read with the seller's session (RLS), so other sellers get a 404.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/media/[messageId]">) {
  const { messageId } = await ctx.params;
  if (!isUuid(messageId)) return new Response("Not found", { status: 404 });

  const supabase = await createClient();
  const { data: message } = await supabase
    .from("messages")
    .select("media_path, media_mime, media_filename")
    .eq("id", messageId)
    .maybeSingle();
  if (!message?.media_path) return new Response("Not found", { status: 404 });

  const bytes = await loadConversationMedia(createAdminClient(), message.media_path);
  if (!bytes) return new Response("Not found", { status: 404 });

  // Only display types that can't run scripts; everything else (HTML, SVG, PDF, Office…) is a download.
  const mime = message.media_mime ?? "application/octet-stream";
  const inline = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(mp4|3gpp|webm|quicktime))$/.test(mime);
  const filename = (message.media_filename || message.media_path.split("/").pop() || "file").replace(/["\\\r\n]/g, "_");

  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": inline ? mime : "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
