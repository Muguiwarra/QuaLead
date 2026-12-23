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
};
