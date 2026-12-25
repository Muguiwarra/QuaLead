// WhatsApp message templates: reading their structure, previewing them and building send payloads.
// No server-only imports: also used by dashboard client components.

export interface TemplateButton {
  type: string; // QUICK_REPLY, URL, PHONE_NUMBER, COPY_CODE, FLOW…
  text?: string;
  url?: string;
  phone_number?: string;
  example?: string[];
}

export interface TemplateComponent {
  type: "HEADER" | "BODY" | "FOOTER" | "BUTTONS" | string;
  format?: "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT" | "LOCATION" | string;
  text?: string;
  buttons?: TemplateButton[];
  example?: Record<string, unknown>;
}

export interface WaTemplate {
  id: string;
  seller_id: string;
  meta_id: string | null;
  name: string;
  language: string;
  status: string;
  category: string | null;
  parameter_format: "POSITIONAL" | "NAMED" | string;
  components: TemplateComponent[];
  rejected_reason: string | null;
  synced_at: string;
}

export type TemplatePurpose = "order_confirmation" | "lead_followup";
export const TEMPLATE_PURPOSES: TemplatePurpose[] = ["order_confirmation", "lead_followup"];

/** Where a variable's value comes from. */
export const VAR_SOURCES = [
  "customer_name",
  "customer_first_name",
  "customer_phone",
  "store_name",
  "order_ref",
  "order_items",
  "order_total",
  "order_total_amount",
  "order_address",
  "product_interest",
  "static",
] as const;
export type VarSource = (typeof VAR_SOURCES)[number];

/** Sources that make sense for each automatic message (static text is always allowed). */
export const PURPOSE_SOURCES: Record<TemplatePurpose, VarSource[]> = {
  order_confirmation: ["customer_name", "customer_first_name", "customer_phone", "store_name", "order_ref", "order_items", "order_total", "order_total_amount", "order_address", "static"],
  lead_followup: ["customer_name", "customer_first_name", "customer_phone", "store_name", "product_interest", "static"],
};

export interface VarMapping {
  /** "field" = the value of one of the store's info fields (collected in chat or from the order). */
  source: VarSource | "field";
  value?: string;
  field_id?: string;
}

export interface TemplateBinding {
  seller_id: string;
  purpose: TemplatePurpose;
  template_name: string;
  template_language: string;
  variables: Record<string, VarMapping>;
  header_media_id: string | null;
  /** Header photo taken from an info field (e.g. the customer's photo) instead of the media library. */
  header_field_id: string | null;
  updated_at: string;
}

export interface TemplateMedia {
  id: string;
  seller_id: string;
  storage_path: string;
  media_type: "image" | "video" | "document";
  mime: string;
  filename: string;
  size: number;
  created_at: string;
}

/** A value to provide when sending: one per variable of the header, body and buttons. */
export interface TemplateSlot {
  key: string; // "header:1", "body:2", "body:first_name", "button:0:1", "button:1:code"
  part: "header" | "body" | "button";
  variable: string; // "1", "first_name", "code"
  buttonIndex?: number;
  label: string; // shown to sellers: "{{1}}", "Button 1 (URL)"…
  example?: string;
}

const VAR_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

export function templateVariables(text: string | undefined): string[] {
  const seen: string[] = [];
  for (const m of (text ?? "").matchAll(VAR_RE)) if (!seen.includes(m[1])) seen.push(m[1]);
  // Positional variables must be sent in numeric order.
  return seen.every((v) => /^\d+$/.test(v)) ? seen.sort((a, b) => Number(a) - Number(b)) : seen;
}

const find = (t: Pick<WaTemplate, "components">, type: string) => t.components.find((c) => c.type?.toUpperCase() === type);

/** The header media a template needs (sent with every message), if any. */
export function headerMediaType(t: Pick<WaTemplate, "components">): "image" | "video" | "document" | "location" | null {
  const format = find(t, "HEADER")?.format?.toUpperCase();
  if (format === "IMAGE") return "image";
  if (format === "VIDEO") return "video";
  if (format === "DOCUMENT") return "document";
  if (format === "LOCATION") return "location";
  return null;
}

function exampleFor(c: TemplateComponent | undefined, kind: "header_text" | "body_text", index: number): string | undefined {
  const ex = c?.example?.[kind] as unknown;
  if (!Array.isArray(ex)) return undefined;
  const flat = Array.isArray(ex[0]) ? (ex[0] as unknown[]) : ex;
  const v = flat[index];
  return typeof v === "string" ? v : undefined;
}

export function templateSlots(t: Pick<WaTemplate, "components">): TemplateSlot[] {
  const slots: TemplateSlot[] = [];
  const header = find(t, "HEADER");
  if (header?.format?.toUpperCase() === "TEXT") {
    templateVariables(header.text).forEach((v, i) =>
      slots.push({ key: `header:${v}`, part: "header", variable: v, label: `Header {{${v}}}`, example: exampleFor(header, "header_text", i) }),
    );
  }
  const body = find(t, "BODY");
  templateVariables(body?.text).forEach((v, i) =>
    slots.push({ key: `body:${v}`, part: "body", variable: v, label: `{{${v}}}`, example: exampleFor(body, "body_text", i) }),
  );
  (find(t, "BUTTONS")?.buttons ?? []).forEach((b, i) => {
    const type = b.type?.toUpperCase();
    if (type === "URL") {
      for (const v of templateVariables(b.url)) {
        slots.push({ key: `button:${i}:${v}`, part: "button", variable: v, buttonIndex: i, label: `${b.text ?? "URL"} (URL {{${v}}})`, example: b.example?.[0] });
      }
    } else if (type === "COPY_CODE") {
      slots.push({ key: `button:${i}:code`, part: "button", variable: "code", buttonIndex: i, label: `${b.text ?? "Copy code"} (code)`, example: b.example?.[0] });
    }
  });
  return slots;
}

/** Template parameters can't contain newlines, tabs or 4+ consecutive spaces. */
export function sanitizeParam(value: string, maxLength = 900): string {
  const clean = value.replace(/[\n\r\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  return clean.length > maxLength ? `${clean.slice(0, maxLength - 1)}…` : clean;
}

const fill = (text: string | undefined, part: string, values: Record<string, string>) =>
  (text ?? "").replace(VAR_RE, (_, v: string) => values[`${part}:${v}`] || `{{${v}}}`);

/** Plain-text rendering of a template with its values (dashboard previews and conversation history). */
export function renderTemplate(t: Pick<WaTemplate, "components">, values: Record<string, string> = {}): string {
  const header = find(t, "HEADER");
  const lines = [
    header?.format?.toUpperCase() === "TEXT" ? `*${fill(header.text, "header", values)}*` : "",
    fill(find(t, "BODY")?.text, "body", values),
    find(t, "FOOTER")?.text ? `_${find(t, "FOOTER")!.text}_` : "",
    ...(find(t, "BUTTONS")?.buttons ?? []).map((b) => `[${b.text ?? b.type}]`),
  ];
  return lines.filter(Boolean).join("\n");
}

export interface HeaderMediaParam {
  type: "image" | "video" | "document";
  link: string;
  filename?: string;
}

/**
 * The `components` of a WhatsApp template send request. Every slot needs a value, and a media header
 * needs media, or WhatsApp rejects the message (e.g. error #132000 for a wrong parameter count).
 */
export function buildSendComponents(
  t: Pick<WaTemplate, "components" | "parameter_format">,
  values: Record<string, string>,
  media: HeaderMediaParam | null,
): { components: Record<string, unknown>[] } | { error: string } {
  const named = t.parameter_format?.toUpperCase() === "NAMED";
  const slots = templateSlots(t);
  const missing = slots.filter((s) => !sanitizeParam(values[s.key] ?? ""));
  if (missing.length) return { error: `No value for ${missing.map((s) => s.label).join(", ")}` };

  const text = (s: TemplateSlot) => ({
    type: "text",
    text: sanitizeParam(values[s.key]),
    ...(named && s.part !== "button" ? { parameter_name: s.variable } : {}),
  });
  const components: Record<string, unknown>[] = [];

  const mediaType = headerMediaType(t);
  if (mediaType === "location") return { error: "Templates with a location header aren't supported" };
  if (mediaType) {
    const an = (w: string) => (w === "image" ? "an image" : `a ${w}`);
    if (!media) return { error: `This template needs ${an(mediaType)} in its header: choose one` };
    if (media.type !== mediaType) return { error: `This template's header needs ${an(mediaType)}, not ${an(media.type)}` };
    const payload = media.type === "document" ? { link: media.link, filename: media.filename ?? "document.pdf" } : { link: media.link };
    components.push({ type: "header", parameters: [{ type: media.type, [media.type]: payload }] });
  } else {
    const headerSlots = slots.filter((s) => s.part === "header");
    if (headerSlots.length) components.push({ type: "header", parameters: headerSlots.map(text) });
  }

  const bodySlots = slots.filter((s) => s.part === "body");
  if (bodySlots.length) components.push({ type: "body", parameters: bodySlots.map(text) });

  for (const s of slots.filter((x) => x.part === "button")) {
    const isCode = s.variable === "code";
    components.push({
      type: "button",
      sub_type: isCode ? "copy_code" : "url",
      index: String(s.buttonIndex),
      parameters: [isCode ? { type: "coupon_code", coupon_code: sanitizeParam(values[s.key], 15) } : { type: "text", text: sanitizeParam(values[s.key]) }],
    });
  }
  return { components };
}

/** Common WhatsApp template languages (code → label). */
export const TEMPLATE_LANGUAGES: Record<string, string> = {
  ar: "العربية (ar)",
  fr: "Français (fr)",
  en: "English (en)",
  en_US: "English US (en_US)",
  en_GB: "English UK (en_GB)",
  es: "Español (es)",
  es_ES: "Español España (es_ES)",
  de: "Deutsch (de)",
  it: "Italiano (it)",
  pt_BR: "Português BR (pt_BR)",
  tr: "Türkçe (tr)",
  nl: "Nederlands (nl)",
};
