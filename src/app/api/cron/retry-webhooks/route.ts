import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { deliverOrderEvent, MAX_RETRY_AGE_MS, type OrderEvent } from "@/lib/seller-webhook";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

const BATCH = 40;

function authorized(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${env.cronSecret()}`);
  const got = Buffer.from(header);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/**
 * Retries failed order-status webhooks whose next_retry_at has passed.
 * Called every 5 minutes by Supabase pg_cron (see migration 20261223000001), or any scheduler
 * sending `Authorization: Bearer $CRON_SECRET`.
 */
async function handle(request: Request) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });

  const db = createAdminClient();
  const { data: due, error } = await db
    .from("webhook_deliveries")
    .select("id, seller_id, order_id, event")
    .is("delivered_at", null)
    .not("next_retry_at", "is", null)
    .lte("next_retry_at", new Date().toISOString())
    .gte("created_at", new Date(Date.now() - MAX_RETRY_AGE_MS).toISOString())
    .order("next_retry_at")
    .limit(BATCH);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  // Expired ones are given up for good.
  await db
    .from("webhook_deliveries")
    .update({ next_retry_at: null })
    .is("delivered_at", null)
    .not("next_retry_at", "is", null)
    .lt("created_at", new Date(Date.now() - MAX_RETRY_AGE_MS).toISOString());

  let delivered = 0;
  const results = await Promise.allSettled(
    (due ?? []).map(async (d) => {
      const res = await deliverOrderEvent(d.seller_id, d.event as OrderEvent, d.order_id, {}, d.id, { inlineRetries: false });
      if (res.ok) delivered++;
    }),
  );
  const failed = results.filter((r) => r.status === "rejected").length;
  return Response.json({ checked: due?.length ?? 0, delivered, errors: failed });
}

export const GET = handle;
export const POST = handle;
