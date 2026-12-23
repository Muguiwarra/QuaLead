/**
 * Normalizes a phone number to WhatsApp's international format: digits only, with country code.
 * "+212 6 12-34-56-78" -> "212612345678"; "0612345678" with default "212" -> "212612345678".
 */
export function normalizePhone(raw: string, defaultCountryCode?: string | null): string | null {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  if (trimmed.startsWith("+")) {
    // already international
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0")) {
    // National format: we need the seller's country code to make it international.
    if (!defaultCountryCode?.replace(/\D/g, "")) return null;
    digits = defaultCountryCode.replace(/\D/g, "") + digits.slice(1);
  } else if (defaultCountryCode && digits.length <= 10) {
    // Local number without the leading 0 (e.g. 612345678)
    const cc = defaultCountryCode.replace(/\D/g, "");
    if (!digits.startsWith(cc)) digits = cc + digits;
  }

  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}
