"use client";

import { useActionState, useRef } from "react";
import { useI18n } from "@/i18n/client";
import { uploadTemplateMedia, type ActionState } from "./actions";

export function MediaUpload() {
  const { t } = useI18n();
  const form = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState<ActionState, FormData>(uploadTemplateMedia, undefined);
  return (
    <form ref={form} action={action} className="flex flex-wrap items-center gap-2">
      <input
        type="file"
        name="file"
        required
        accept="image/jpeg,image/png,video/mp4,video/3gpp,application/pdf"
        onChange={() => form.current?.requestSubmit()}
        disabled={pending}
        className="text-sm file:me-2 file:rounded-md file:border file:border-zinc-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium hover:file:bg-zinc-50"
      />
      {pending && <span className="text-sm text-zinc-500">{t.templates.uploading}</span>}
      {state?.error && <span className="text-sm text-red-600">{state.error}</span>}
    </form>
  );
}
