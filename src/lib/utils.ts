import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Format a number as currency with the appropriate symbol, preserving sign.
 * Integrity note: DO NOT strip the sign here. Many callers wrap the result in a
 * colored <span> so color implies sign; a prefix minus is redundant in that case
 * but never wrong. Places that don't use color (audit report, totals, deltas)
 * rely on this function preserving sign — without it a negative net worth or
 * negative reconciliation delta renders identically to a positive one.
 * @param amount The amount to format
 * @param currency The currency code (e.g., "USD", "EUR", "GBP")
 * @returns Formatted currency string (e.g., "$100.00", "-₹50.00", "€100.00")
 */
export function formatCurrency(amount: number, currency: string = "USD"): string {
  const currencySymbols: Record<string, string> = {
    USD: "$",
    EUR: "€",
    GBP: "£",
    INR: "₹",
    JPY: "¥",
    CAD: "C$",
    AUD: "A$",
    CHF: "CHF",
    CNY: "¥",
    SGD: "S$",
  };

  const symbol = currencySymbols[currency] || currency;
  const sign = amount < 0 ? "-" : "";
  return `${sign}${symbol}${Math.abs(amount).toFixed(2)}`;
}

/**
 * Format a date string as dd/mm/yyyy.
 * For YYYY-MM-DD we parse the parts directly so the displayed date matches the value
 * (no Date/timezone quirks). Other formats fall back to Date parsing.
 * @param dateString The date string (prefer YYYY-MM-DD; other formats use Date parsing)
 * @returns Formatted date string in dd/mm/yyyy format
 */
export function formatDate(dateString: string): string {
  const trimmed = dateString?.trim() ?? "";
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const year = y!;
    const month = m!.padStart(2, "0");
    const day = d!.padStart(2, "0");
    return `${day}/${month}/${year}`;
  }
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return trimmed || "Invalid date";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
}
