"use client";

import { useActionState } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/client";
import { saveHandoffMessage, type HandoffState } from "./actions";

const MAX = 1000;

/** The fixed message customers get when the AI hands the conversation to the team. */
export function HandoffForm({ message, attempts }: { message: string; attempts: number }) {
  const { t } = useI18n();
  const [state, action, pending] = useActionState<HandoffState, FormData>(saveHandoffMessage, undefined);
  return (
    <form action={action} className="card space-y-3 p-5">
      <div>
        <h2 className="font-medium">{t.handoff.title}</h2>
        <p className="text-sm text-zinc-500">{t.handoff.subtitle}</p>
      </div>
      <ul className="list-disc space-y-0.5 ps-5 text-sm text-zinc-600">
        <li>{t.handoff.whenComplete}</li>
        <li>{t.handoff.whenHuman}</li>
      </ul>
      <label className="block">
        <span className="label">{t.handoff.message}</span>
        <textarea name="handoff_message" rows={3} required maxLength={MAX} dir="auto" defaultValue={message} className="input" />
        <span className="hint">{fmt(t.handoff.hint, { max: MAX })}</span>
      </label>
      <label className="block">
        <span className="label">{t.handoff.attempts}</span>
        <select name="confirmation_attempts" defaultValue={String(attempts)} className="input w-auto">
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>{fmt(t.handoff.attemptsOption, { count: n })}</option>
          ))}
        </select>
        <span className="hint block">{t.handoff.attemptsHint}</span>
      </label>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.ok && !pending && <p className="text-sm text-emerald-700">{t.common.saved}</p>}
      <button type="submit" disabled={pending} className="btn-primary">{pending ? t.common.saving : t.common.save}</button>
    </form>
  );
}
