"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useI18n } from "@/i18n/client";
import type { AuthState } from "./actions";

export function AuthForm({
  mode,
  action,
}: {
  mode: "login" | "signup";
  action: (prev: AuthState, formData: FormData) => Promise<AuthState>;
}) {
  const { t } = useI18n();
  const [state, formAction, pending] = useActionState(action, undefined);

  return (
    <form action={formAction} className="space-y-4">
      {mode === "signup" && (
        <label className="block">
          <span className="label">{t.auth.storeName}</span>
          <input name="store_name" required className="input" placeholder={t.auth.storeNamePlaceholder} />
        </label>
      )}
      <label className="block">
        <span className="label">{t.auth.email}</span>
        <input name="email" type="email" required autoComplete="email" className="input" />
      </label>
      <label className="block">
        <span className="label">{t.auth.password}</span>
        <input
          name="password"
          type="password"
          required
          minLength={mode === "signup" ? 8 : undefined}
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          className="input"
        />
      </label>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.message && <p className="text-sm text-emerald-700">{state.message}</p>}

      <button type="submit" disabled={pending} className="btn-primary w-full">
        {pending ? t.common.pleaseWait : mode === "login" ? t.auth.login : t.auth.createAccount}
      </button>

      <p className="text-center text-sm text-zinc-500">
        {mode === "login" ? (
          <>
            {t.auth.noAccount} <Link href="/signup" className="link">{t.auth.signUp}</Link>
          </>
        ) : (
          <>
            {t.auth.haveAccount} <Link href="/login" className="link">{t.auth.login}</Link>
          </>
        )}
      </p>
    </form>
  );
}
