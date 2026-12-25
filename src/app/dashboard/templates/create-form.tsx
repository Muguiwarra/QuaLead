"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { TemplatePreview } from "@/components/template-preview";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/client";
import { TEMPLATE_LANGUAGES, templateVariables, type TemplateComponent } from "@/lib/templates";
import { createTemplateAction, type ActionState } from "./actions";
import type { MediaOption } from "./binding-form";

type HeaderType = "none" | "text" | "image" | "video" | "document";

/** New template, submitted to Meta for review. */
export function CreateTemplateForm({ media, defaultLanguage }: { media: MediaOption[]; defaultLanguage: string }) {
  const { t } = useI18n();
  const c = t.templates.create;
  const [state, action, pending] = useActionState<ActionState, FormData>(createTemplateAction, undefined);
  const [headerType, setHeaderType] = useState<HeaderType>("none");
  const [headerText, setHeaderText] = useState("");
  const [mediaId, setMediaId] = useState("");
  const [body, setBody] = useState("");
  const [footer, setFooter] = useState("");
  const [replies, setReplies] = useState("");
  const [urlText, setUrlText] = useState("");
  const [examples, setExamples] = useState<Record<string, string>>({});

  const vars = templateVariables(body);
  const headerVars = headerType === "text" ? templateVariables(headerText) : [];
  const chosen = media.find((m) => m.id === mediaId);

  // Live preview with the examples.
  const components: TemplateComponent[] = [
    ...(headerType === "text" ? [{ type: "HEADER", format: "TEXT", text: headerText }] : headerType !== "none" ? [{ type: "HEADER", format: headerType.toUpperCase() }] : []),
    { type: "BODY", text: body || c.bodyPlaceholder },
    ...(footer ? [{ type: "FOOTER", text: footer }] : []),
    {
      type: "BUTTONS",
      buttons: [
        ...replies.split("\n").map((r) => r.trim()).filter(Boolean).slice(0, 3).map((text) => ({ type: "QUICK_REPLY", text })),
        ...(urlText ? [{ type: "URL", text: urlText }] : []),
      ],
    },
  ];
  const values: Record<string, string> = Object.fromEntries(vars.map((v) => [`body:${v}`, examples[v] ?? ""]));
  if (headerVars.length) values["header:1"] = examples.header ?? "";

  const insertVariable = () => setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}{{${vars.length + 1}}}`);

  return (
    <form action={action} className="card space-y-5 p-5">
      <div>
        <h2 className="font-medium">{c.title}</h2>
        <p className="text-sm text-zinc-500">{c.subtitle}</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_auto]">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <label>
              <span className="label">{c.name}</span>
              <input name="name" required pattern="[a-z0-9_]+" maxLength={512} className="input font-mono" placeholder="order_confirmation_v2" />
              <span className="hint">{c.nameHint}</span>
            </label>
            <label>
              <span className="label">{c.language}</span>
              <select name="language" defaultValue={defaultLanguage in TEMPLATE_LANGUAGES ? defaultLanguage : "ar"} className="input">
                {Object.entries(TEMPLATE_LANGUAGES).map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">{c.category}</span>
              <select name="category" defaultValue="UTILITY" className="input">
                <option value="UTILITY">{c.utility}</option>
                <option value="MARKETING">{c.marketing}</option>
              </select>
              <span className="hint">{c.categoryHint}</span>
            </label>
          </div>

          <div className="space-y-2">
            <span className="label">{c.header}</span>
            <select name="header_type" value={headerType} onChange={(e) => setHeaderType(e.target.value as HeaderType)} className="input">
              <option value="none">{c.headerNone}</option>
              <option value="text">{c.headerText}</option>
              <option value="image">{t.templates.mediaTypes.image}</option>
              <option value="video">{t.templates.mediaTypes.video}</option>
              <option value="document">{t.templates.mediaTypes.document}</option>
            </select>
            {headerType === "text" && (
              <>
                <input name="header_text" maxLength={60} dir="auto" value={headerText} onChange={(e) => setHeaderText(e.target.value)} className="input" placeholder={c.headerTextPlaceholder} />
                {headerVars.length > 0 && (
                  <input name="header_example" required dir="auto" value={examples.header ?? ""} onChange={(e) => setExamples((x) => ({ ...x, header: e.target.value }))} className="input" placeholder={fmt(c.exampleFor, { variable: "{{1}}" })} />
                )}
              </>
            )}
            {(headerType === "image" || headerType === "video" || headerType === "document") && (
              <>
                <select name="header_media_id" required value={mediaId} onChange={(e) => setMediaId(e.target.value)} className="input">
                  <option value="" disabled>{t.templates.chooseMedia}</option>
                  {media.filter((m) => m.media_type === headerType).map((m) => (
                    <option key={m.id} value={m.id}>{m.filename}</option>
                  ))}
                </select>
                <span className="hint block">{c.headerMediaHint}</span>
              </>
            )}
          </div>

          <label className="block">
            <span className="label">{c.body}</span>
            <textarea name="body" required rows={5} maxLength={1024} dir="auto" value={body} onChange={(e) => setBody(e.target.value)} className="input" placeholder={c.bodyPlaceholder} />
            <span className="hint flex flex-wrap items-center gap-2">
              {c.bodyHint}
              <button type="button" onClick={insertVariable} className="rounded border border-zinc-300 px-1.5 font-mono text-[11px] hover:bg-zinc-50">
                + {`{{${vars.length + 1}}}`}
              </button>
            </span>
          </label>
          {vars.length > 0 && (
            <div className="space-y-2">
              <span className="label">{c.examples}</span>
              {vars.map((v) => (
                <div key={v} className="grid items-center gap-2 sm:grid-cols-[4rem_1fr]">
                  <span className="font-mono text-xs text-zinc-600">{`{{${v}}}`}</span>
                  <input name={`example_${v}`} required dir="auto" value={examples[v] ?? ""} onChange={(e) => setExamples((x) => ({ ...x, [v]: e.target.value }))} className="input py-1.5" placeholder={c.examplePlaceholder} />
                </div>
              ))}
              <span className="hint block">{c.examplesHint}</span>
            </div>
          )}

          <label className="block">
            <span className="label">{c.footer} <span className="font-normal text-zinc-400">({t.common.optional})</span></span>
            <input name="footer" maxLength={60} dir="auto" value={footer} onChange={(e) => setFooter(e.target.value)} className="input" />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="label">{c.quickReplies} <span className="font-normal text-zinc-400">({t.common.optional})</span></span>
              <textarea name="quick_replies" rows={3} dir="auto" value={replies} onChange={(e) => setReplies(e.target.value)} className="input" placeholder={c.quickRepliesPlaceholder} />
              <span className="hint">{c.quickRepliesHint}</span>
            </label>
            <div className="space-y-2">
              <span className="label">{c.urlButton} <span className="font-normal text-zinc-400">({t.common.optional})</span></span>
              <input name="url_text" maxLength={25} dir="auto" value={urlText} onChange={(e) => setUrlText(e.target.value)} className="input" placeholder={c.urlTextPlaceholder} />
              <input name="url" dir="ltr" className="input font-mono" placeholder="https://my-store.com/track/{{1}}" />
              <input name="url_example" dir="ltr" className="input font-mono" placeholder={c.urlExamplePlaceholder} />
              <span className="hint block">{c.urlHint}</span>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <span className="label">{c.preview}</span>
          <TemplatePreview components={components} values={values} mediaUrl={chosen?.media_type === "image" ? chosen.url : null} mediaLabel={chosen?.filename} />
        </div>
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">{pending ? c.submitting : c.submit}</button>
        <Link href="/dashboard/templates" className="btn">{t.common.cancel}</Link>
      </div>
    </form>
  );
}
