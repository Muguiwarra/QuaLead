"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fmt } from "@/i18n/config";
import { getI18n } from "@/i18n/server";
import { getCurrentSeller } from "@/lib/seller";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncTemplates, TEMPLATE_MEDIA_BUCKET } from "@/lib/template-service";
import {
  headerMediaType,
  PURPOSE_SOURCES,
  TEMPLATE_LANGUAGES,
  TEMPLATE_PURPOSES,
  templateSlots,
  templateVariables,
  type TemplateMedia,
  type TemplatePurpose,
  type VarMapping,
  type VarSource,
  type WaTemplate,
} from "@/lib/templates";
import { ensureWaba } from "@/lib/waba";
import { createTemplate, sellerCreds, uploadTemplateSample } from "@/lib/whatsapp";

const PATH = "/dashboard/templates";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type ActionState = { error?: string; ok?: boolean } | undefined;

// ---------- Refresh from Meta ----------

export async function refreshTemplates(): Promise<ActionState> {
  const { seller } = await getCurrentSeller();
  try {
    await syncTemplates(createAdminClient(), seller);
  } catch (e) {
    return { error: msg(e) };
  }
  revalidatePath(PATH);
  return { ok: true };
}

// ---------- Media library ----------

const LIMITS: Record<TemplateMedia["media_type"], number> = { image: 5 * 1024 * 1024, video: 16 * 1024 * 1024, document: 16 * 1024 * 1024 };

/** Detects the real file type from its first bytes (never trust the browser's MIME type). */
function sniff(b: Uint8Array): { mime: string; type: TemplateMedia["media_type"]; ext: string } | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", type: "image", ext: "jpg" };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", type: "image", ext: "png" };
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return { mime: "application/pdf", type: "document", ext: "pdf" };
  const box = String.fromCharCode(...b.slice(4, 8));
  if (box === "ftyp") {
    const brand = String.fromCharCode(...b.slice(8, 11));
    return brand.startsWith("3g") ? { mime: "video/3gpp", type: "video", ext: "3gp" } : { mime: "video/mp4", type: "video", ext: "mp4" };
  }
  return null;
}

export async function uploadTemplateMedia(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const [{ seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: t.errors.noFile };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniff(bytes);
  if (!kind) return { error: t.templates.mediaType };
  if (bytes.byteLength > LIMITS[kind.type]) return { error: fmt(t.templates.mediaTooLarge, { max: LIMITS[kind.type] / 1024 / 1024 }) };

  const db = createAdminClient();
  const path = `${seller.id}/${randomUUID()}.${kind.ext}`;
  const { error: upErr } = await db.storage.from(TEMPLATE_MEDIA_BUCKET).upload(path, bytes, { contentType: kind.mime, cacheControl: "31536000", upsert: false });
  if (upErr) return { error: fmt(t.errors.uploadFailed, { error: upErr.message }) };
  const filename = (file.name || `file.${kind.ext}`).replace(/[^\w.\- ]+/g, "_").slice(0, 120);
  const { error } = await db.from("template_media").insert({
    seller_id: seller.id,
    storage_path: path,
    media_type: kind.type,
    mime: kind.mime,
    filename,
    size: bytes.byteLength,
  });
  if (error) {
    await db.storage.from(TEMPLATE_MEDIA_BUCKET).remove([path]);
    return { error: error.message };
  }
  revalidatePath(PATH);
  return { ok: true };
}

export async function deleteTemplateMedia(mediaId: string) {
  const { seller } = await getCurrentSeller();
  const db = createAdminClient();
  const { data: media } = await db.from("template_media").select("*").eq("id", mediaId).eq("seller_id", seller.id).maybeSingle<TemplateMedia>();
  if (!media) return;
  await db.storage.from(TEMPLATE_MEDIA_BUCKET).remove([media.storage_path]);
  await db.from("template_media").delete().eq("id", media.id);
  revalidatePath(PATH);
}

// ---------- Automatic messages: template + variables + header media ----------

export async function saveBinding(purpose: TemplatePurpose, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const [{ seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  if (!TEMPLATE_PURPOSES.includes(purpose)) return { error: t.errors.invalid };
  const db = createAdminClient();

  const [name, language] = String(formData.get("template") ?? "").split("::");
  const { data: template } = await db
    .from("whatsapp_templates")
    .select("*")
    .eq("seller_id", seller.id)
    .eq("name", name ?? "")
    .eq("language", language ?? "")
    .maybeSingle<WaTemplate>();
  if (!template) return { error: t.templates.chooseTemplate };

  // The store's info fields can fill variables ("field:<id>") and an image header (a photo field).
  const { data: fields } = await db.from("collection_fields").select("id, type").eq("seller_id", seller.id).returns<{ id: string; type: string }[]>();
  const fieldType = new Map((fields ?? []).map((f) => [f.id, f.type]));

  const variables: Record<string, VarMapping> = {};
  for (const slot of templateSlots(template)) {
    const raw = String(formData.get(`src:${slot.key}`) ?? "");
    if (raw.startsWith("field:")) {
      const fieldId = raw.slice(6);
      const type = fieldType.get(fieldId);
      if (!type || type === "image") return { error: fmt(t.templates.mapVariable, { variable: slot.label }) };
      variables[slot.key] = { source: "field", field_id: fieldId };
      continue;
    }
    const source = raw as VarSource;
    if (!PURPOSE_SOURCES[purpose].includes(source)) return { error: fmt(t.templates.mapVariable, { variable: slot.label }) };
    const value = String(formData.get(`val:${slot.key}`) ?? "").trim().slice(0, 500);
    if (source === "static" && !value) return { error: fmt(t.templates.staticEmpty, { variable: slot.label }) };
    variables[slot.key] = source === "static" ? { source, value } : { source };
  }

  let headerMediaId: string | null = null;
  let headerFieldId: string | null = null;
  const needed = headerMediaType(template);
  if (needed === "location") return { error: t.templates.locationUnsupported };
  const headerChoice = String(formData.get("header_media_id") ?? "");
  if (needed === "image" && headerChoice.startsWith("field:")) {
    headerFieldId = headerChoice.slice(6);
    if (fieldType.get(headerFieldId) !== "image") return { error: fmt(t.templates.headerMediaNeeded, { type: t.templates.mediaTypes.image }) };
  } else if (needed) {
    const id = headerChoice;
    const { data: media } = await db.from("template_media").select("*").eq("id", id).eq("seller_id", seller.id).maybeSingle<TemplateMedia>();
    if (!media || media.media_type !== needed) return { error: fmt(t.templates.headerMediaNeeded, { type: t.templates.mediaTypes[needed] }) };
    headerMediaId = media.id;
  }

  const { error } = await db.from("template_bindings").upsert(
    {
      seller_id: seller.id,
      purpose,
      template_name: template.name,
      template_language: template.language,
      variables,
      header_media_id: headerMediaId,
      header_field_id: headerFieldId,
    },
    { onConflict: "seller_id,purpose" },
  );
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { ok: true };
}

// ---------- New template (submitted to Meta for review) ----------

export async function createTemplateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const [{ seller }, { t }] = await Promise.all([getCurrentSeller(), getI18n()]);
  const e = t.templates.create.errors;
  const get = (k: string) => String(formData.get(k) ?? "").trim();

  const name = get("name").toLowerCase();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) return { error: e.name };
  const language = get("language");
  if (!(language in TEMPLATE_LANGUAGES)) return { error: e.language };
  const category = get("category");
  if (category !== "MARKETING" && category !== "UTILITY") return { error: e.category };

  const components: Record<string, unknown>[] = [];
  const db = createAdminClient();
  try {
    await ensureWaba(db, seller);
  } catch (err) {
    return { error: msg(err) };
  }

  // Header
  const headerType = get("header_type");
  if (headerType === "text") {
    const text = get("header_text");
    if (!text || text.length > 60) return { error: e.headerText };
    const vars = templateVariables(text);
    if (vars.length > 1 || (vars.length === 1 && vars[0] !== "1")) return { error: e.headerVars };
    const example = get("header_example");
    if (vars.length && !example) return { error: e.examples };
    components.push({ type: "HEADER", format: "TEXT", text, ...(vars.length ? { example: { header_text: [example] } } : {}) });
  } else if (headerType === "image" || headerType === "video" || headerType === "document") {
    const { data: media } = await db
      .from("template_media")
      .select("*")
      .eq("id", get("header_media_id"))
      .eq("seller_id", seller.id)
      .maybeSingle<TemplateMedia>();
    if (!media || media.media_type !== headerType) return { error: fmt(t.templates.headerMediaNeeded, { type: t.templates.mediaTypes[headerType] }) };
    const { data: blob, error: dlErr } = await db.storage.from(TEMPLATE_MEDIA_BUCKET).download(media.storage_path);
    if (dlErr || !blob) return { error: dlErr?.message ?? "Media not found" };
    let handle: string;
    try {
      handle = await uploadTemplateSample(sellerCreds(seller), new Uint8Array(await blob.arrayBuffer()), media.mime, media.filename);
    } catch (err) {
      return { error: fmt(e.sampleUpload, { error: msg(err) }) };
    }
    components.push({ type: "HEADER", format: headerType.toUpperCase(), example: { header_handle: [handle] } });
  }

  // Body: {{1}}…{{n}} in order, with an example for each (Meta reviews them).
  const body = get("body");
  if (!body || body.length > 1024) return { error: e.body };
  const vars = templateVariables(body);
  if (vars.some((v, i) => v !== String(i + 1))) return { error: e.bodyVars };
  if (/^\s*\{\{/.test(body) || /\}\}\s*$/.test(body)) return { error: e.bodyEdges };
  const examples = vars.map((v) => get(`example_${v}`));
  if (examples.some((x) => !x)) return { error: e.examples };
  components.push({ type: "BODY", text: body, ...(vars.length ? { example: { body_text: [examples] } } : {}) });

  const footer = get("footer");
  if (footer) {
    if (footer.length > 60 || templateVariables(footer).length) return { error: e.footer };
    components.push({ type: "FOOTER", text: footer });
  }

  // Buttons: up to 3 quick replies + one website button.
  const buttons: Record<string, unknown>[] = [];
  const replies = get("quick_replies").split("\n").map((s) => s.trim()).filter(Boolean);
  if (replies.length > 3 || replies.some((r) => r.length > 25)) return { error: e.quickReplies };
  for (const text of replies) buttons.push({ type: "QUICK_REPLY", text });
  const urlText = get("url_text");
  const url = get("url");
  if (urlText || url) {
    if (!urlText || urlText.length > 25 || !/^https:\/\/\S+$/.test(url)) return { error: e.urlButton };
    const urlVars = templateVariables(url);
    if (urlVars.length > 1 || (urlVars.length === 1 && (urlVars[0] !== "1" || !url.endsWith("{{1}}")))) return { error: e.urlVars };
    const urlExample = get("url_example");
    if (urlVars.length && !urlExample) return { error: e.examples };
    buttons.push({ type: "URL", text: urlText, url, ...(urlVars.length ? { example: [url.replace("{{1}}", urlExample)] } : {}) });
  }
  if (buttons.length) components.push({ type: "BUTTONS", buttons });

  try {
    const created = await createTemplate(sellerCreds(seller), { name, language, category, parameter_format: "positional", components });
    await db.from("whatsapp_templates").upsert(
      {
        seller_id: seller.id,
        meta_id: created.id,
        name,
        language,
        status: created.status ?? "PENDING",
        category: created.category ?? category,
        parameter_format: "POSITIONAL",
        components,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "seller_id,name,language" },
    );
  } catch (err) {
    return { error: fmt(e.meta, { error: msg(err) }) };
  }
  revalidatePath(PATH);
  redirect(`${PATH}?created=${encodeURIComponent(name)}`);
}
