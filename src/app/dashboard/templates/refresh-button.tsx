"use client";

import { useActionState } from "react";
import { useI18n } from "@/i18n/client";
import { refreshTemplates, type ActionState } from "./actions";

export function RefreshButton() {
  const { t } = useI18n();
  const [state, action, pending] = useActionState<ActionState, FormData>(() => refreshTemplates(), undefined);
  return (
    <form action={action} className="flex items-center gap-2">
      {state?.error && <span className="max-w-xs text-xs text-red-600">{state.error}</span>}
      <button type="submit" disabled={pending} className="btn">{pending ? t.templates.refreshing : t.templates.refresh}</button>
    </form>
  );
}
