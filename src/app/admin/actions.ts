"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { createAdminClient } from "@/lib/supabase/admin";

export async function setSuspended(sellerId: string, suspended: boolean) {
  await requireAdmin();
  await createAdminClient().from("sellers").update({ suspended }).eq("id", sellerId);
  revalidatePath("/admin", "layout");
}
