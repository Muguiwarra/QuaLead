"use client";

import { useActionState, useState } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/client";
import type { Seller } from "@/lib/types";
import { TTS_VOICES } from "@/lib/voices";
import {
  previewVoice,
  rotateApiKey,
  saveSettings,
  saveStatusWebhook,
  saveWhatsApp,
  sendTestWebhook,
  testWhatsApp,
  type ApiKeyState,
  type SettingsState,
  type VoicePreviewState,
  type WebhookState,
  type WhatsAppState,
} from "./actions";

export type SafeSeller = Omit<Seller, "wa_access_token_enc" | "wa_app_secret_enc"> & {
  has_access_token: boolean;
  has_app_secret: boolean;
};

export function CopyField({ label, value }: { label: string; value: string }) {
  const { t } = useI18n();
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="flex gap-2">
        <input readOnly value={value} className="input font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn shrink-0" onClick={() => navigator.clipboard.writeText(value)}>{t.common.copy}</button>
      </div>
    </label>
  );
}

// ---------------- WhatsApp ----------------
export function WhatsAppForm({ seller, webhookUrl }: { seller: SafeSeller; webhookUrl: string }) {
  const { t } = useI18n();
  const s = t.settings;
  const [state, action, pending] = useActionState<WhatsAppState, FormData>(saveWhatsApp, undefined);
  const [testState, testAction, testing] = useActionState<WhatsAppState, FormData>(testWhatsApp, undefined);
  const result = testState ?? state;

  return (
    <section id="whatsapp" className="card scroll-mt-20 space-y-5 p-5">
      <div>
        <h2 className="flex flex-wrap items-center gap-2 font-medium">
          {s.waTitle}
          {seller.wa_connected_at ? (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">
              {fmt(s.waConnected, { number: seller.wa_display_phone_number ?? "" })} {seller.wa_verified_name && `(${seller.wa_verified_name})`}
            </span>
          ) : (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{s.waNotConnected}</span>
          )}
        </h2>
        <p className="text-sm text-zinc-500">{s.waSubtitle}</p>
      </div>

      <ol className="list-decimal space-y-1 ps-5 text-sm text-zinc-600">
        <li>
          {s.waStep1}{" "}
          <a className="link" href="https://developers.facebook.com/apps" target="_blank">developers.facebook.com</a>
        </li>
        <li>{s.waStep2}</li>
        <li>{s.waStep3}</li>
        <li>{s.waStep4}</li>
        <li>{s.waStep5}</li>
        <li>{s.waStep6}</li>
      </ol>

      <div className="grid gap-4 sm:grid-cols-2">
        <CopyField label={s.webhookUrl} value={webhookUrl} />
        <CopyField label={s.verifyToken} value={seller.wa_verify_token} />
      </div>

      <form action={action} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="label">{s.phoneNumberId}</span>
            <input name="wa_phone_number_id" defaultValue={seller.wa_phone_number_id ?? ""} className="input font-mono" required />
          </label>
          <label>
            <span className="label">{s.wabaId}</span>
            <input name="wa_business_account_id" defaultValue={seller.wa_business_account_id ?? ""} className="input font-mono" required />
          </label>
          <label>
            <span className="label">{s.accessToken}</span>
            <input name="wa_access_token" type="password" autoComplete="off" placeholder={seller.has_access_token ? s.savedKeep : "EAAG…"} className="input font-mono" />
          </label>
          <label>
            <span className="label">{s.appSecret}</span>
            <input name="wa_app_secret" type="password" autoComplete="off" placeholder={seller.has_app_secret ? s.savedKeep : ""} className="input font-mono" />
          </label>
        </div>
        <p className="hint">{s.encryptedHint}</p>
        <div className="flex gap-2">
          <button type="submit" disabled={pending} className="btn-primary">{pending ? s.connecting : s.saveTest}</button>
          {seller.has_access_token && (
            <button formAction={testAction} disabled={testing} className="btn">{testing ? s.testing : s.testAgain}</button>
          )}
        </div>
      </form>

      {result?.error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{result.error}</p>}
      {result?.check && (
        <div className="space-y-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          <p>
            {fmt(s.checkConnected, { number: result.check.displayPhoneNumber, name: result.check.verifiedName })}
            {result.check.qualityRating && <> · {fmt(s.checkQuality, { rating: result.check.qualityRating })}</>}
          </p>
          <p>
            {result.check.subscribed
              ? s.checkSubscribed
              : fmt(s.checkNotSubscribed, { error: result.check.subscribeError ?? t.common.unknown })}
          </p>
          {[seller.wa_order_template_name, seller.wa_lead_template_name].map((name) => {
            const found = result.check!.templates.filter((tpl) => tpl.name === name);
            return (
              <p key={name}>
                {fmt(s.templateLabel, { name })}{" "}
                {found.length
                  ? found
                      .map((tpl) =>
                        fmt(s.templateFound, {
                          language: tpl.language,
                          icon: tpl.status === "APPROVED" ? "✅" : "⚠️",
                          status: tpl.status,
                          params: tpl.bodyParams,
                        }),
                      )
                      .join(" · ")
                  : s.templateMissing}
              </p>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------------- Store, AI, templates ----------------
export function SettingsForm({ seller }: { seller: SafeSeller }) {
  const { t } = useI18n();
  const s = t.settings;
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettings, undefined);

  return (
    <form action={action} className="space-y-6">
      <section className="card space-y-4 p-5">
        <h2 className="font-medium">{s.storeTitle}</h2>
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
          <label>
            <span className="label">{s.storeName}</span>
            <input name="store_name" required dir="auto" defaultValue={seller.store_name} className="input" />
          </label>
          <label>
            <span className="label">{s.currency}</span>
            <input name="currency" required defaultValue={seller.currency} maxLength={3} className="input uppercase" />
          </label>
          <label>
            <span className="label">{s.countryCode}</span>
            <input name="default_country_code" defaultValue={seller.default_country_code ?? ""} placeholder={s.countryCodePlaceholder} className="input" />
            <span className="hint">{s.countryCodeHint}</span>
          </label>
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <div>
          <h2 className="font-medium">{s.aiTitle}</h2>
          <p className="text-sm text-zinc-500">{s.aiSubtitle}</p>
        </div>
        <label className="block">
          <span className="label">{s.storeInfo}</span>
          <textarea name="store_description" rows={10} dir="auto" defaultValue={seller.store_description} className="input" placeholder={s.storeInfoPlaceholder} />
        </label>
        <label className="block">
          <span className="label">{s.instructions}</span>
          <textarea name="agent_instructions" rows={5} dir="auto" defaultValue={seller.agent_instructions} className="input" placeholder={s.instructionsPlaceholder} />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="ai_handle_inbound" defaultChecked={seller.ai_handle_inbound} className="mt-0.5 size-4" />
          <span>
            {s.handleInbound}
            <span className="block text-zinc-500">{s.handleInboundHint}</span>
          </span>
        </label>
      </section>

      <VoiceSection seller={seller} />

      <section className="card space-y-4 p-5">
        <div>
          <h2 className="font-medium">{s.templatesTitle}</h2>
          <p className="text-sm text-zinc-500">{s.templatesSubtitle}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <label>
            <span className="label">{s.orderTemplate}</span>
            <input name="wa_order_template_name" required defaultValue={seller.wa_order_template_name} className="input font-mono" />
            <span className="hint">{s.orderTemplateHint}</span>
          </label>
          <label>
            <span className="label">{s.languageCode}</span>
            <input name="wa_order_template_language" required defaultValue={seller.wa_order_template_language} className="input font-mono" placeholder="ar, fr, en_US…" />
          </label>
          <label>
            <span className="label">{s.leadTemplate}</span>
            <input name="wa_lead_template_name" required defaultValue={seller.wa_lead_template_name} className="input font-mono" />
            <span className="hint">{s.leadTemplateHint}</span>
          </label>
          <label>
            <span className="label">{s.languageCode}</span>
            <input name="wa_lead_template_language" required defaultValue={seller.wa_lead_template_language} className="input font-mono" placeholder="ar, fr, en_US…" />
          </label>
        </div>
      </section>

      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="btn-primary">{pending ? t.common.saving : s.saveSettings}</button>
        {state?.ok && <span className="text-sm text-emerald-700">{t.common.saved}</span>}
        {state?.error && <span className="text-sm text-red-600">{state.error}</span>}
      </div>
    </form>
  );
}

// ---------------- API key ----------------
export function ApiKeyCard({ prefix, createdAt }: { prefix: string | null; createdAt: string | null }) {
  const { t } = useI18n();
  const s = t.settings;
  const [state, action, pending] = useActionState<ApiKeyState, FormData>(rotateApiKey, undefined);
  return (
    <section className="card space-y-3 p-5">
      <div>
        <h2 className="font-medium">{s.apiKeyTitle}</h2>
        <p className="text-sm text-zinc-500">{s.apiKeySubtitle}</p>
      </div>
      {state?.key ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3">
          <p className="text-sm font-medium text-emerald-800">{s.newKeyNotice}</p>
          <code className="mt-2 block rounded bg-white p-2 font-mono text-sm break-all">{state.key}</code>
        </div>
      ) : prefix ? (
        <p className="text-sm">
          {s.currentKey} <code className="font-mono">{prefix}…</code>
          {createdAt && <span className="text-zinc-500"> {fmt(s.keyCreated, { date: createdAt.slice(0, 10) })}</span>}
        </p>
      ) : (
        <p className="text-sm text-orange-700">{s.noKey}</p>
      )}
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <form
        action={action}
        onSubmit={(e) => {
          if (prefix && !confirm(s.confirmRegenerate)) e.preventDefault();
        }}
      >
        <button type="submit" disabled={pending} className="btn">
          {pending ? s.generating : prefix ? s.regenerate : s.generate}
        </button>
      </form>
    </section>
  );
}

// ---------------- Status webhook ----------------
export function StatusWebhookForm({ url, secret }: { url: string | null; secret: string }) {
  const { t } = useI18n();
  const s = t.settings;
  const [state, action, pending] = useActionState<WebhookState, FormData>(saveStatusWebhook, undefined);
  const [testState, testAction, testing] = useActionState<WebhookState, FormData>(sendTestWebhook, undefined);
  const result = testState ?? state;
  return (
    <form action={action} className="space-y-4">
      <label className="block">
        <span className="label">{s.hookUrl}</span>
        <input name="status_webhook_url" type="url" defaultValue={url ?? ""} placeholder="https://myshop.com/webhooks/qualead" className="input font-mono" />
        <span className="hint">{s.hookHint}</span>
      </label>
      <CopyField label={s.signingSecret} value={secret} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending} className="btn-primary">{pending ? t.common.saving : t.common.save}</button>
        {url && <button formAction={testAction} disabled={testing} className="btn">{testing ? t.common.sending : s.sendTest}</button>}
        {result?.ok && <span className="text-sm text-emerald-700">{result.ok}</span>}
        {result?.error && <span className="text-sm text-red-600">{result.error}</span>}
      </div>
    </form>
  );
}

// ---------------- Voice notes ----------------
function VoiceSection({ seller }: { seller: SafeSeller }) {
  const { t } = useI18n();
  const s = t.settings;
  const [voice, setVoice] = useState(seller.ai_voice_name);
  const [preview, previewAction, previewing] = useActionState<VoicePreviewState, FormData>(previewVoice, undefined);

  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="font-medium">{s.voiceTitle}</h2>
        <p className="text-sm text-zinc-500">{s.voiceSubtitle}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label>
          <span className="label">{s.voiceMode}</span>
          <select name="ai_voice_replies" defaultValue={seller.ai_voice_replies} className="input">
            <option value="auto">{s.voiceAuto}</option>
            <option value="off">{s.voiceOff}</option>
          </select>
        </label>
        <label>
          <span className="label">{s.voiceName}</span>
          <div className="flex gap-2">
            <select name="ai_voice_name" value={voice} onChange={(e) => setVoice(e.target.value)} className="input">
              {Object.entries(TTS_VOICES).map(([name, style]) => (
                <option key={name} value={name}>{name} — {style}</option>
              ))}
            </select>
            <button formAction={previewAction} formNoValidate disabled={previewing} className="btn shrink-0">
              {previewing ? s.voicePreviewing : `▶ ${s.voicePreview}`}
            </button>
          </div>
        </label>
      </div>
      {preview?.audio && <audio key={preview.audio.length} controls autoPlay src={preview.audio} className="w-full max-w-md" />}
      {preview?.error && <p className="text-sm text-red-600">{preview.error}</p>}
      <p className="hint">{s.voiceAccentNote}</p>
    </section>
  );
}
