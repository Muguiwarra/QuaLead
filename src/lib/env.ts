import "server-only";

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

export const env = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabasePublishableKey: () =>
    required(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
  supabaseSecretKey: () =>
    required("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY),

  /** 32-byte key (base64 or hex) used to encrypt sellers' WhatsApp tokens at rest. */
  encryptionKey: () => required("ENCRYPTION_KEY", process.env.ENCRYPTION_KEY),
  /** Comma-separated emails allowed into /admin. */
  adminEmails: () =>
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  /** Public base URL, used to show sellers their webhook URL. Falls back to the request host. */
  appUrl: () => process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, ""),

  whatsappGraphVersion: () => process.env.WHATSAPP_GRAPH_VERSION || "v23.0",

  geminiApiKey: () => required("GEMINI_API_KEY", process.env.GEMINI_API_KEY),
  geminiModel: () => process.env.GEMINI_MODEL || "gemini-3.1-pro-preview",
  /** Fast model used to transcribe voice notes and describe photos when they arrive. */
  geminiFastModel: () => process.env.GEMINI_FAST_MODEL || "gemini-3.5-flash-lite",
  /** Text-to-speech model for AI voice notes. */
  geminiTtsModel: () => process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts",
  /** Qualead's Shopify app (Dev Dashboard). Without these, the Shopify integration is hidden. */
  shopifyClientId: () => process.env.SHOPIFY_CLIENT_ID || null,
  shopifyClientSecret: () => required("SHOPIFY_CLIENT_SECRET", process.env.SHOPIFY_CLIENT_SECRET),
  shopifyApiVersion: () => process.env.SHOPIFY_API_VERSION || "2026-10",
  /** Shared secret for /api/cron/* (also stored in Supabase Vault as qualead_cron_secret). */
  cronSecret: () => required("CRON_SECRET", process.env.CRON_SECRET),
};
