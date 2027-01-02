import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Today as `YYYY-MM-DD` on the user's device. `toISOString()` gives the UTC
 * date, which in the Philippines is still yesterday until 8 AM.
 */
export function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** For a request that never reached the server, instead of the browser's own "Failed to fetch". */
export const OFFLINE_MESSAGE = "Could not connect. Check your internet connection and try again."

/** "1 transaction", "2 transactions". For words that only take an "s". */
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`
}

/** "₱1,065.50" */
export function peso(amount: number): string {
  return `₱${amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
