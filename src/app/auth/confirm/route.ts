import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Handles email confirmation links (PKCE `code` or `token_hash`). */
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const supabase = await createClient();
  const code = p.get("code");
  const tokenHash = p.get("token_hash");
  const type = p.get("type") as EmailOtpType | null;

  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      : { error: new Error("Missing code") };

  return NextResponse.redirect(new URL(error ? "/login?error=confirm" : "/dashboard", request.url));
}
