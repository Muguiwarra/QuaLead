import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { Seller } from "@/lib/types";
import { findWabaForPhone, isWabaId, sellerCreds, WhatsAppError } from "@/lib/whatsapp";

type Db = ReturnType<typeof createAdminClient>;

/**
 * Makes sure the seller's "WhatsApp Business Account ID" really is the account that owns their number
 * (Meta shows several look-alike IDs: business portfolio, app, phone number…). A wrong one is replaced
 * with the right account when the token can see it. Returns the corrected id, or null when nothing changed.
 */
export async function ensureWaba(db: Db, seller: Seller): Promise<{ fixedFrom: string | null; wabaId: string }> {
  const creds = sellerCreds(seller);
  if (creds.businessAccountId && (await isWabaId(creds, creds.businessAccountId))) {
    return { fixedFrom: null, wabaId: creds.businessAccountId };
  }
  const found = await findWabaForPhone(creds);
  if (!found) {
    throw new WhatsAppError(
      `The WhatsApp Business Account ID in Settings (${creds.businessAccountId ?? "empty"}) isn't the account of your number. ` +
        "In Meta Business Suite → Settings → Accounts → WhatsApp accounts, copy the ID of the account that has your number, " +
        "and make sure your access token has the whatsapp_business_management permission for it.",
    );
  }
  const { error } = await db.from("sellers").update({ wa_business_account_id: found }).eq("id", seller.id);
  if (error) throw new Error(error.message);
  const previous = seller.wa_business_account_id;
  seller.wa_business_account_id = found;
  return { fixedFrom: previous ?? "", wabaId: found };
}
