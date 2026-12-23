import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Seller } from "@/lib/types";

/** The logged-in seller + an RLS-scoped Supabase client. Redirects to /login if signed out. */
export const getCurrentSeller = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");

  const { data: seller } = await supabase.from("sellers").select("*").eq("owner_id", userId).single<Seller>();
  if (!seller) redirect("/login?error=no-seller");

  return { supabase, seller, email: (data.claims.email as string | undefined) ?? null };
});
