import type { CollectionField } from "@/lib/types";

export const MAX_FIELDS = 30;
export const MAX_VALUE_CHARS = 2000;
export const MAX_HANDOFF_CHARS = 1000;

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Short, stable reference the AI uses to name a field or a message. */
export const shortRef = (id: string) => id.slice(0, 8);

/**
 * Validates and normalizes a text-like value for a field (images are handled separately).
 * Error messages are in English: they go back to the AI, or are mapped to dictionary keys by the dashboard.
 */
export function normalizeValue(
  field: Pick<CollectionField, "type" | "options">,
  raw: unknown,
): { value: string } | { error: "empty" | "number" | "date" | "choice" | "image" | "phone"; message: string } {
  const text = String(raw ?? "").trim().slice(0, MAX_VALUE_CHARS);
  if (!text) return { error: "empty", message: "value is empty" };
  switch (field.type) {
    case "text":
      return { value: text };
    case "number": {
      const n = Number(text.replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(n)) return { error: "number", message: `"${text}" is not a number. Pass digits only (e.g. 1500).` };
      return { value: String(n) };
    }
    case "phone": {
      const digits = text.replace(/^00/, "").replace(/\D/g, "");
      if (digits.length < 6 || digits.length > 15) return { error: "phone", message: `"${text}" is not a phone number.` };
      return { value: digits };
    }
    case "date": {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
      const d = m && new Date(`${text}T00:00:00Z`);
      if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== text) {
        return { error: "date", message: `"${text}" is not a date. Use YYYY-MM-DD.` };
      }
      return { value: text };
    }
    case "choice": {
      const match = field.options.find((o) => norm(o) === norm(text));
      if (!match) return { error: "choice", message: `"${text}" is not an allowed answer. Allowed: ${field.options.join(" | ")}` };
      return { value: match };
    }
    case "image":
      return { error: "image", message: "This field is a photo: pass image_ref (the ref of the customer's photo message)." };
  }
}

/** One option per line (or comma-separated), de-duplicated, empty ones dropped. */
export function parseOptions(raw: string): string[] {
  const parts = raw.includes("\n") ? raw.split("\n") : raw.split(",");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const v = p.trim().slice(0, 100);
    if (v && !seen.has(norm(v))) {
      seen.add(norm(v));
      out.push(v);
    }
  }
  return out.slice(0, 30);
}
