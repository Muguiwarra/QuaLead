import "server-only";
import { headers } from "next/headers";
import { env } from "@/lib/env";

/** Public base URL of the app: NEXT_PUBLIC_APP_URL, else the request's host. */
export async function appBaseUrl(): Promise<string> {
  const configured = env.appUrl();
  if (configured) return configured;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

export const SHOPIFY_STATE_COOKIE = "shopify_oauth_state";
