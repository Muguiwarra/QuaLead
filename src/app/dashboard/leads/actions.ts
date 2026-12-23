"use server";

import { revalidatePath } from "next/cache";
import { sendLeadIntro } from "@/lib/outreach";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Lead, LeadStatus } from "@/lib/types";

async function ownLead(leadId: string) {
  const { supabase, seller } = await getCurrentSeller();
  const { data: lead } = await supabase.from("leads").select("*").eq("id", leadId).single<Lead>();
  if (!lead || lead.seller_id !== seller.id) throw new Error("Lead not found");
  return { seller, lead };
}

export async function resendLeadIntro(leadId: string) {
  const { seller } = await ownLead(leadId);
  if (seller.suspended) throw new Error("Store suspended");
  await sendLeadIntro(leadId);
  revalidatePath(`/dashboard/leads/${leadId}`);
}

export async function setLeadStatus(leadId: string, status: LeadStatus) {
  const { lead } = await ownLead(leadId);
  await createAdminClient().from("leads").update({ status, status_reason: "Set manually by the store" }).eq("id", lead.id);
  revalidatePath(`/dashboard/leads/${leadId}`);
}
