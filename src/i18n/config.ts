export const LOCALES = ["fr", "ar", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "fr";
export const LOCALE_COOKIE = "lang";

export const LOCALE_NAMES: Record<Locale, string> = { fr: "Français", ar: "العربية", en: "English" };

export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);
export const dirOf = (l: Locale) => (l === "ar" ? "rtl" : "ltr");

/** Intl locale used for dates and money. ar-MA keeps Latin digits, as used in Morocco. */
export const intlLocale = (l: Locale) => ({ fr: "fr-FR", ar: "ar-MA", en: "en-GB" })[l];

/** Replaces {name} placeholders. */
export function fmt(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}

export function fmtDate(value: string | number | Date, locale: Locale, style: "datetime" | "date" | "short" = "short") {
  const d = new Date(value);
  const opts: Intl.DateTimeFormatOptions =
    style === "date" ? { dateStyle: "medium" } : style === "datetime" ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "short", timeStyle: "short" };
  return d.toLocaleString(intlLocale(locale), opts);
}
