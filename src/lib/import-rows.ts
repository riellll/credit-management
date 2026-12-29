/**
 * Rules for a row the user is about to import, shared by the upload review
 * table and POST /api/transactions so the two can never disagree.
 *
 * Every cell in the review table is editable, so a row reaching the server is
 * user input, not parser output. The save route used to accept anything and
 * fill a missing date with today and a missing amount with 0 — invisible while
 * rows came straight from the PDF parser, wrong once people can type into them.
 */

/** One spending row as POST /api/transactions accepts it. */
export type ImportRow = { date: string; title: string; amount: number };

/** Large enough for a year of statements; small enough to edit in a modal. */
export const MAX_IMPORT_ROWS = 2000;
export const MAX_TITLE_LENGTH = 200;
export const MAX_STATEMENT_NAME_LENGTH = 200;

/** The start of `text`, at most `max` characters, never ending in half an emoji. */
export function cutText(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}

/** A `YYYY-MM-DD` string naming a real calendar day in a plausible range. */
export function isValidTxDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y < 1990 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export type RowProblem = "date" | "title" | "amount";

export function rowProblems(row: { date?: unknown; title?: unknown; amount?: unknown }): RowProblem[] {
  const problems: RowProblem[] = [];
  if (!isValidTxDate(row.date)) problems.push("date");
  if (typeof row.title !== "string" || !row.title.trim() || row.title.length > MAX_TITLE_LENGTH) {
    problems.push("title");
  }
  // Spending is a positive magnitude (see "Spending Model" in CLAUDE.md).
  if (typeof row.amount !== "number" || !Number.isFinite(row.amount) || row.amount <= 0 || row.amount >= 1e9) {
    problems.push("amount");
  }
  return problems;
}
