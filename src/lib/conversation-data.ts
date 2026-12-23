import "server-only";
import type { getCurrentSeller } from "@/lib/seller";
import type { Conversation, Message } from "@/lib/types";

type SellerClient = Awaited<ReturnType<typeof getCurrentSeller>>["supabase"];

export async function loadThread(supabase: SellerClient, conversationId: string) {
  const [{ data: conversation }, { data: messages }] = await Promise.all([
    supabase.from("conversations").select("*").eq("id", conversationId).maybeSingle<Conversation>(),
    supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(300)
      .returns<Message[]>(),
  ]);
  return { conversation, messages: (messages ?? []).reverse() };
}
