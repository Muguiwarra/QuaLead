import { getI18n } from "@/i18n/server";
import type { Channel } from "@/lib/types";

const STYLE: Record<Channel, string> = {
  whatsapp: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  form: "bg-sky-50 text-sky-800 ring-sky-200",
};

/** WhatsApp or Form: where an order or lead came from (same labels as the Shopify "Source:" tags). */
export async function ChannelBadge({ channel }: { channel: Channel }) {
  const { t } = await getI18n();
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STYLE[channel]}`}>
      {channel === "whatsapp" ? "💬 " : "📝 "}
      {t.channel[channel]}
    </span>
  );
}
