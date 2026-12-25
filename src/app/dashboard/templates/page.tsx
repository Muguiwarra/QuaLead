import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { TemplatePreview } from "@/components/template-preview";
import { fmt, fmtDate } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncTemplates, templateMediaUrl } from "@/lib/template-service";
import { TEMPLATE_PURPOSES, type TemplateBinding, type TemplateMedia, type WaTemplate } from "@/lib/templates";
import { deleteTemplateMedia } from "./actions";
import { BindingForm, type FieldOption, type MediaOption } from "./binding-form";
import { CreateTemplateForm } from "./create-form";
import { MediaUpload } from "./media-upload";
import { RefreshButton } from "./refresh-button";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t.templates.title };
}

const STATUS_STYLE: Record<string, string> = {
  APPROVED: "bg-emerald-100 text-emerald-800",
  PENDING: "bg-amber-100 text-amber-800",
  IN_APPEAL: "bg-amber-100 text-amber-800",
  REJECTED: "bg-red-100 text-red-700",
  PAUSED: "bg-orange-100 text-orange-800",
  DISABLED: "bg-zinc-200 text-zinc-600",
};

export default async function TemplatesPage({ searchParams }: PageProps<"/dashboard/templates">) {
  const sp = await searchParams;
  const [{ supabase, seller }, { t, locale }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const tt = t.templates;

  const [{ data: cached }, { data: bindings }, { data: mediaRows }, { data: fieldRows }] = await Promise.all([
    supabase.from("whatsapp_templates").select("*").eq("seller_id", seller.id).order("name").returns<WaTemplate[]>(),
    supabase.from("template_bindings").select("*").eq("seller_id", seller.id).returns<TemplateBinding[]>(),
    supabase.from("template_media").select("*").eq("seller_id", seller.id).order("created_at", { ascending: false }).returns<TemplateMedia[]>(),
    supabase.from("collection_fields").select("id, label, type").eq("seller_id", seller.id).eq("active", true).order("position").returns<FieldOption[]>(),
  ]);

  // First visit: load the templates from Meta automatically.
  let templates = cached;
  let syncError: string | null = null;
  if (!templates?.length && seller.wa_connected_at) {
    try {
      templates = await syncTemplates(createAdminClient(), seller);
    } catch (e) {
      syncError = e instanceof Error ? e.message : String(e);
    }
  }
  const list = templates ?? [];
  const media: MediaOption[] = (mediaRows ?? []).map((m) => ({ id: m.id, media_type: m.media_type, filename: m.filename, url: templateMediaUrl(m.storage_path) }));
  const lastSync = list.reduce<string | null>((max, x) => (!max || x.synced_at > max ? x.synced_at : max), null);
  const isNew = sp.new === "1";
  const created = typeof sp.created === "string" ? sp.created : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{tt.title}</h1>
          <p className="max-w-2xl text-sm text-zinc-500">{tt.subtitle}</p>
        </div>
        <div className="flex gap-2">
          <RefreshButton />
          {!isNew && <Link href="/dashboard/templates?new=1" className="btn-primary">{tt.newTemplate}</Link>}
        </div>
      </div>

      {!seller.wa_connected_at && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {tt.connectFirst} <Link href="/dashboard/settings#whatsapp" className="link">{t.banners.connectNow}</Link>
        </p>
      )}
      {syncError && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{fmt(tt.syncFailed, { error: syncError })}</p>}
      {created && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{fmt(tt.created, { name: created })}</p>}

      {isNew && <CreateTemplateForm media={media} defaultLanguage={bindings?.[0]?.template_language ?? "ar"} />}

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-medium">{tt.automaticTitle}</h2>
          <p className="text-sm text-zinc-500">{tt.automaticSubtitle}</p>
        </div>
        {TEMPLATE_PURPOSES.map((purpose) => (
          <BindingForm
            key={purpose}
            purpose={purpose}
            templates={list}
            binding={bindings?.find((b) => b.purpose === purpose) ?? null}
            media={media}
            fields={fieldRows ?? []}
          />
        ))}
      </section>

      <section className="card space-y-3 p-5">
        <div>
          <h2 className="font-medium">{tt.mediaTitle}</h2>
          <p className="text-sm text-zinc-500">{tt.mediaSubtitle}</p>
        </div>
        <MediaUpload />
        {media.length > 0 ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {media.map((m) => (
              <li key={m.id} className="overflow-hidden rounded-lg border border-zinc-200 text-xs">
                <a href={m.url} target="_blank" className="block">
                  {m.media_type === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.url} alt="" className="aspect-square w-full object-cover" />
                  ) : (
                    <div className="flex aspect-square items-center justify-center bg-zinc-100 text-3xl">{m.media_type === "video" ? "🎬" : "📄"}</div>
                  )}
                </a>
                <div className="flex items-center justify-between gap-1 p-1.5">
                  <span dir="auto" className="truncate" title={m.filename}>{m.filename}</span>
                  <form action={deleteTemplateMedia.bind(null, m.id)}>
                    <SubmitButton className="text-red-700 hover:underline" pendingText="…" aria-label={t.common.delete}>✕</SubmitButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-500">{tt.noMedia}</p>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-medium">{tt.yourTemplates}</h2>
            <p className="text-sm text-zinc-500">{tt.yourTemplatesHint}</p>
          </div>
          {lastSync && <span className="text-xs text-zinc-400">{fmt(tt.lastSync, { time: fmtDate(lastSync, locale) })}</span>}
        </div>
        {list.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.map((x) => (
              <div key={x.id} className="card space-y-3 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium">{x.name}</span>
                  <span className="text-xs text-zinc-500">{x.language}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[x.status] ?? "bg-zinc-100 text-zinc-700"}`}>
                    {tt.status[x.status as keyof typeof tt.status] ?? x.status}
                  </span>
                  {x.category && <span className="text-xs text-zinc-400">{x.category.toLowerCase()}</span>}
                </div>
                {x.rejected_reason && <p className="text-xs text-red-600">{fmt(tt.rejectedReason, { reason: x.rejected_reason })}</p>}
                <TemplatePreview components={x.components} />
              </div>
            ))}
          </div>
        ) : (
          <p className="card p-8 text-center text-sm text-zinc-500">{tt.noTemplates}</p>
        )}
      </section>
    </div>
  );
}
