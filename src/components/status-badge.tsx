import { getI18n } from "@/i18n/server";
import type { LeadStatus, OrderStatus } from "@/lib/types";

const ORDER_STYLE: Record<OrderStatus, string> = {
  pending: "bg-zinc-100 text-zinc-700",
  awaiting_confirmation: "bg-amber-100 text-amber-800",
  confirmed: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-zinc-200 text-zinc-600",
  failed: "bg-red-100 text-red-700",
};

const LEAD_STYLE: Record<LeadStatus, string> = {
  new: "bg-zinc-100 text-zinc-700",
  contacted: "bg-sky-100 text-sky-800",
  in_conversation: "bg-amber-100 text-amber-800",
  converted: "bg-emerald-100 text-emerald-800",
  lost: "bg-zinc-200 text-zinc-600",
  failed: "bg-red-100 text-red-700",
};

const base = "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium";

export async function StatusBadge({ status }: { status: OrderStatus }) {
  const { t } = await getI18n();
  return <span className={`${base} ${ORDER_STYLE[status]}`}>{t.status.order[status]}</span>;
}

export async function LeadBadge({ status }: { status: LeadStatus }) {
  const { t } = await getI18n();
  return <span className={`${base} ${LEAD_STYLE[status]}`}>{t.status.lead[status]}</span>;
}

export async function AttentionBadge() {
  const { t } = await getI18n();
  return <span className={`${base} bg-orange-100 text-orange-800`}>{t.status.needsAttention}</span>;
}
