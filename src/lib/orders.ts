import type { Product } from "@/lib/types";

export interface RequestedItem {
  name: string;
  quantity: number;
}

export interface ResolvedLine {
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number | null;
  properties?: { name: string; value: string }[];
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Matches requested items against the seller's catalog by SKU, then by name (case-insensitive). */
export function resolveItems(products: Product[], items: RequestedItem[]) {
  const bySku = new Map<string, Product>();
  const byName = new Map<string, Product>();
  for (const p of products) {
    if (p.sku) bySku.set(norm(p.sku), p);
    byName.set(norm(p.name), p);
  }

  const lines: ResolvedLine[] = [];
  const unmatched: string[] = [];
  for (const item of items) {
    const key = norm(item.name);
    const product = bySku.get(key) ?? byName.get(key);
    if (!product) unmatched.push(item.name);
    lines.push({
      product_id: product?.id ?? null,
      product_name: product?.name ?? item.name.trim(),
      quantity: item.quantity,
      unit_price: product?.price != null ? Number(product.price) : null,
    });
  }
  return { lines, unmatched };
}

/** Total is only known when every line has a price. */
export function computeTotal(lines: Pick<ResolvedLine, "quantity" | "unit_price">[]): number | null {
  if (lines.some((l) => l.unit_price == null)) return null;
  return Math.round(lines.reduce((sum, l) => sum + l.quantity * (l.unit_price ?? 0), 0) * 100) / 100;
}

export function summarizeItems(lines: Pick<ResolvedLine, "quantity" | "product_name">[]): string {
  return lines.map((l) => `${l.quantity} x ${l.product_name}`).join(", ");
}

export function formatMoney(amount: number | null | undefined, currency: string, locale = "en"): string {
  if (amount == null) return "—";
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** WhatsApp only allows free-form messages within 24h of the customer's last message. */
export function isReplyWindowOpen(lastCustomerMessageAt: string | null): boolean {
  if (!lastCustomerMessageAt) return false;
  return Date.now() - new Date(lastCustomerMessageAt).getTime() < 24 * 3600 * 1000;
}
