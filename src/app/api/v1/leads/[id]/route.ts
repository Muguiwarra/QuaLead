import { isUuid, jsonError, LEAD_API_COLUMNS, requireApiSeller } from "@/lib/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";

/** GET /api/v1/leads/:id — `:id` is our lead id, or `ext:<your external_id>`. */
export async function GET(request: Request, ctx: RouteContext<"/api/v1/leads/[id]">) {
  const seller = await requireApiSeller(request);
  if (seller instanceof Response) return seller;

  const { id } = await ctx.params;
  const decoded = decodeURIComponent(id);
  let query = createAdminClient().from("leads").select(LEAD_API_COLUMNS).eq("seller_id", seller.id);
  if (decoded.startsWith("ext:")) query = query.eq("external_id", decoded.slice(4));
  else if (isUuid(decoded)) query = query.eq("id", decoded);
  else return jsonError(404, "Lead not found");

  const { data: lead } = await query.maybeSingle();
  if (!lead) return jsonError(404, "Lead not found");
  return Response.json(lead);
}
