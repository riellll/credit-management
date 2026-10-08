import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Today's date as "YYYY-MM-DD" in the browser's local timezone.
 *
 * `new Date().toISOString()` is UTC, not local time. Spendwise is built for
 * Philippines users (UTC+8), so for any local time between midnight and 8 AM
 * PHT, the UTC calendar date is still "yesterday" — a date field defaulted
 * this way silently pre-fills the wrong day during that window.
 */
export function todayLocalISO(): string {
  const d = new Date();
  const offsetMs = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - offsetMs).toISOString().split("T")[0];
}

/**
 * Neutralizes CSV formula injection (CWE-1236): prefixing a leading
 * `=`, `+`, `-`, or `@` with an apostrophe stops Excel/Sheets from
 * evaluating the cell as a formula when the exported file is opened.
 * Quoting a CSV field (for embedded commas/quotes) does not by itself
 * prevent this — the leading character still triggers it — so this is
 * applied independently wherever a field holds free text a user can set,
 * such as a transaction title or a renamed statement.
 */
export function neutralizeCsvFormula(value: string): string {
  return /^[=+\-@]/.test(value) ? `'${value}` : value;
}