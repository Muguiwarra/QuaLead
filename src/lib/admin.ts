import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

/** Platform admins are the emails listed in ADMIN_EMAILS. Everyone else gets a 404. */
export const requireAdmin = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect("/login");
  const email = String(data.claims.email ?? "").toLowerCase();
  if (!email || !env.adminEmails().includes(email)) notFound();
  return { email };
});

export interface SellerStats {
  seller_id: string;
  orders_total: number;
  orders_confirmed: number;
  orders_cancelled: number;
  orders_awaiting: number;
  orders_failed: number;
  revenue_confirmed: number;
  leads_total: number;
  leads_converted: number;
  last_order_at: string | null;
}

export function rate(part: number, total: number) {
  return total ? `${Math.round((part / total) * 100)}%` : "—";
}

export function daysAgoIso(days: number) {
  return new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
}
