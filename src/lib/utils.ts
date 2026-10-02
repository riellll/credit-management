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