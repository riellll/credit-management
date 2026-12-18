/**
 * Reads a user-supplied CSV into rows for the upload review table.
 *
 * Runs in the browser: unlike a PDF, a CSV needs no server-side extraction,
 * and keeping it client-side means the column picker can re-read the file
 * instantly. Nothing here is trusted — POST /api/transactions re-validates
 * every row with the rules in ./import-rows.
 *
 * Files come from two very different places, which is why so much is detected
 * rather than fixed:
 *   - our template, or a sheet someone typed up: `Date, Description, Amount`,
 *     positive amounts, ISO or local dates
 *   - a bank or e-wallet export: preamble lines above the header, separate
 *     Debit/Credit columns, or one signed Amount column where money in and
 *     money out differ only by sign
 */
import { MAX_TITLE_LENGTH } from "@/lib/import-rows";
import { isStatementType, statementTypeLabel, type StatementType } from "@/lib/transactions";

/** The import format. Exports use the same columns so a file round-trips. */
export const CSV_COLUMNS = ["Date", "Description", "Amount", "Spent From", "Statement"] as const;

export const CSV_TEMPLATE = [
  "Date,Description,Amount,Spent From",
  "2026-02-25,Jollibee Makati,245.00,Cash",
  "2026-02-26,Grab ride to office,189.50,Wallet",
  "",
].join("\r\n");

// ── Export ─────────────────────────────────────────────────────────────────

/**
 * One CSV field. Text a spreadsheet would run as a formula (=, +, -, @) gets a
 * leading apostrophe — descriptions come from bank statements and user input,
 * and a cell like `=HYPERLINK(...)` must not execute when the file is opened.
 * readCsvRows strips the apostrophe again on import.
 */
function csvField(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

type ExportStatement = {
  transaction_name?: string;
  type?: StatementType;
  data: { date?: string | null; title?: string | null; amount?: number | null; type?: StatementType }[];
};

/** A user's saved transactions in the import format, oldest first. */
export function buildExportCsv(statements: ExportStatement[]): string {
  const rows = statements.flatMap((s) =>
    s.data.map((t) => ({
      date: (t.date ?? "").slice(0, 10),
      title: t.title ?? "",
      amount: t.amount != null ? Math.abs(t.amount).toFixed(2) : "",
      source: statementTypeLabel(t.type ?? s.type),
      statement: s.transaction_name ?? "",
    }))
  );
  rows.sort((a, b) => a.date.localeCompare(b.date));
  const lines = [
    CSV_COLUMNS.join(","),
    ...rows.map((r) => [r.date, r.title, r.amount, r.source, r.statement].map(csvField).join(",")),
  ];
  return lines.join("\r\n") + "\r\n";
}

/** Browser download. The BOM makes Excel read the file as UTF-8 (₱, ñ). */
export function downloadCsv(filename: string, text: string) {
  const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Every Export button: the user's data, in the same format the importer reads. */
export function downloadExport(statements: ExportStatement[]) {
  if (!statements.some((s) => s.data.length)) return;
  // Local date: toISOString() is UTC, a day behind in Manila before 8 a.m.
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  downloadCsv(`spendwise_export_${today}.csv`, buildExportCsv(statements));
}

// ── Parsing ────────────────────────────────────────────────────────────────

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const delimiter = detectDelimiter(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        field += c;
      }
    } else if (c === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
    } else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }

  return rows.map((r) => r.map((cell) => cell.trim())).filter((r) => r.some((cell) => cell !== ""));
}

/** Excel writes `;` or tabs in some locales; pick whichever the first line uses most. */
function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const unquoted = firstLine.replace(/"[^"]*"/g, "");
  let best = ",";
  let bestCount = 0;
  for (const d of [",", ";", "\t"]) {
    const count = unquoted.split(d).length - 1;
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

// ── Columns ────────────────────────────────────────────────────────────────

export type ColumnRole = "date" | "description" | "amount" | "moneyIn" | "source";
export type ColumnMap = Record<ColumnRole, number | null>;

/**
 * Header names per role, best match first. Matching is on lowercase
 * alphanumerics, so "Amount (PHP)" is `amountphp` and "Date & Time" is
 * `datetime`. Order matters: when a file has both "Date" and "Post Date" the
 * transaction date wins, matching what the PDF parsers record.
 */
const SYNONYMS: Record<ColumnRole, string[]> = {
  date: [
    "date", "transactiondate", "txndate", "transdate", "trandate", "datetime", "dateandtime",
    "dateposted", "valuedate", "postdate", "posteddate", "postingdate",
  ],
  description: [
    "description", "details", "title", "merchant", "particulars", "narration", "narrative",
    "transactiondetails", "transactiondescription", "remarks", "memo", "payee", "transaction",
    "item", "name", "notes", "note",
  ],
  amount: [
    "amount", "amountphp", "spent", "spending", "debit", "debits", "debitamount", "withdrawal",
    "withdrawals", "moneyout", "outflow", "cost", "price", "total", "php", "value",
  ],
  moneyIn: ["credit", "credits", "creditamount", "deposit", "deposits", "moneyin", "inflow", "received"],
  source: ["spentfrom", "source", "paidwith", "paymentmethod", "paymentsource", "account", "method"],
};

const normalizeHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

export function detectColumns(headers: string[]): ColumnMap {
  const map: ColumnMap = { date: null, description: null, amount: null, moneyIn: null, source: null };
  const taken = new Set<number>();
  for (const role of Object.keys(SYNONYMS) as ColumnRole[]) {
    let bestCol = -1;
    let bestRank = Infinity;
    for (let col = 0; col < headers.length; col++) {
      if (taken.has(col)) continue;
      const rank = SYNONYMS[role].indexOf(normalizeHeader(headers[col]));
      if (rank >= 0 && rank < bestRank) {
        bestCol = col;
        bestRank = rank;
      }
    }
    if (bestCol >= 0) {
      map[role] = bestCol;
      taken.add(bestCol);
    }
  }
  return map;
}

/**
 * Index of the header row, or -1 when the file has none.
 *
 * Bank exports often open with account-holder lines before the real header,
 * so look a little way down for a row that names at least two roles.
 */
function findHeaderRow(table: string[][]): number {
  for (let i = 0; i < Math.min(table.length, 15); i++) {
    const found = Object.values(detectColumns(table[i])).filter((c) => c !== null).length;
    if (found >= 2) return i;
  }
  // No recognisable header. If the first row already holds a date it is data.
  const first = table[0] ?? [];
  return first.some((cell) => parseDateCell(cell, "mdy") !== null) ? -1 : 0;
}

// ── Cells ──────────────────────────────────────────────────────────────────

export type DateOrder = "mdy" | "dmy";

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const NUMERIC_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:$|[\sT])/;

function iso(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A date without a year is this year's, unless that would put it in the future. */
function yearFor(month: number, day: number, today: Date): number {
  const y = today.getFullYear();
  return new Date(y, month - 1, day) > today ? y - 1 : y;
}

const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** Any common date spelling to `YYYY-MM-DD`, or null if it can't be read. */
export function parseDateCell(raw: string, order: DateOrder, today = new Date()): string | null {
  const s = raw.trim();
  if (!s) return null;
  let m: RegExpExecArray | null;

  // 2026-02-25, 2026/02/25, 2026-02-25T08:30:00Z
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[\sT])/.exec(s))) {
    return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  // 02/25/2026 or 25/02/2026, depending on the file
  if ((m = NUMERIC_DATE.exec(s))) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const [month, day] = order === "mdy" ? [a, b] : [b, a];
    return iso(fullYear(m[3]), month, day);
  }
  // 25 Feb 2026, 25-Feb-26, 25 February
  if ((m = /^(\d{1,2})[\s\-/]*([A-Za-z]{3,9})\.?,?[\s\-/]*(\d{4}|\d{2})?(?:$|\s)/.exec(s))) {
    const month = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (!month) return null;
    const day = Number(m[1]);
    return iso(m[3] ? fullYear(m[3]) : yearFor(month, day, today), month, day);
  }
  // Feb 25, 2026 / February 25 2026 / Feb 25
  if ((m = /^([A-Za-z]{3,9})\.?[\s\-/]*(\d{1,2})(?:st|nd|rd|th)?,?[\s\-/]*(\d{4})?(?:$|\s)/.exec(s))) {
    const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (!month) return null;
    const day = Number(m[2]);
    return iso(m[3] ? Number(m[3]) : yearFor(month, day, today), month, day);
  }
  return null;
}

/**
 * Whether slashed dates are month-first or day-first.
 *
 * One unambiguous cell (a 25 in either position) settles it for the whole
 * file. With none, guess month-first — the Philippine convention — and report
 * it as ambiguous so the review screen can offer the other reading.
 */
export function detectDateOrder(cells: string[]): { order: DateOrder; ambiguous: boolean } {
  let sawNumeric = false;
  for (const cell of cells) {
    const m = NUMERIC_DATE.exec(cell.trim());
    if (!m) continue;
    sawNumeric = true;
    if (Number(m[1]) > 12) return { order: "dmy", ambiguous: false };
    if (Number(m[2]) > 12) return { order: "mdy", ambiguous: false };
  }
  return { order: "mdy", ambiguous: sawNumeric };
}

/**
 * A money cell to a signed number, or null if it isn't one.
 *
 * Handles `₱1,234.56`, `PHP 1,234.56`, `-1,234.56`, `- 1,234.56`, `(1,234.56)`
 * and the ledger suffixes `1,234.56 CR` / `1,234.56-`. Rejects anything with
 * words before the number, so a description in the wrong column reads as
 * missing rather than as a figure.
 */
export function parseAmountCell(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  let negative = false;

  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (/\s*CR$/i.test(s)) {
    negative = true;
    s = s.replace(/\s*CR$/i, "");
  } else {
    s = s.replace(/\s*DR$/i, "");
  }
  if (/\d\s*-$/.test(s)) {
    negative = true;
    s = s.replace(/-$/, "");
  }

  const firstDigit = s.search(/\d/);
  if (firstDigit < 0) return null;
  const prefix = s.slice(0, firstDigit);
  if (!/^[\s+\-₱$]*(?:php|p)?[\s+\-₱$.]*$/i.test(prefix)) return null;
  if (prefix.includes("-")) negative = true;

  const body = s.slice(firstDigit).replace(/[,\s]/g, "").replace(/(?:php|₱)$/i, "");
  if (!/^\d+(?:\.\d+)?$/.test(body)) return null;

  const n = Number(body);
  return negative ? -n : n;
}

/**
 * A Spent From cell to a source, or null to use the file's default. Accepts
 * our own labels and the obvious ways people write them.
 */
export function parseSourceCell(raw: string): StatementType | null {
  const v = raw.trim().toLowerCase();
  if (isStatementType(v)) return v;
  const word = v.replace(/[^a-z]/g, "");
  if (["creditcard", "card", "cc", "credit"].includes(word)) return "credit_card";
  if (["wallet", "ewallet", "gcash", "maya", "paymaya", "debit", "debitcard", "bank"].includes(word)) return "wallet";
  if (word === "cash") return "cash";
  return null;
}

export type SpendingSign = "positive" | "negative";

/**
 * Which sign means "spent" in a single signed Amount column.
 *
 * A typed-up sheet records spending as positive; a bank ledger usually shows
 * it as negative. When both signs appear, most rows in a spending record are
 * spending, so the majority sign wins — and the review screen lets the user
 * flip it.
 */
function detectSpendingSign(values: (number | null)[]): { sign: SpendingSign; mixed: boolean } {
  let pos = 0;
  let neg = 0;
  for (const v of values) {
    if (v === null || v === 0) continue;
    if (v > 0) pos++;
    else neg++;
  }
  if (neg === 0) return { sign: "positive", mixed: false };
  if (pos === 0) return { sign: "negative", mixed: false };
  return { sign: neg >= pos ? "negative" : "positive", mixed: true };
}

// ── Putting it together ────────────────────────────────────────────────────

export type CsvSettings = {
  columns: ColumnMap;
  dateOrder: DateOrder;
  spendingSign: SpendingSign;
};

export type CsvAnalysis = {
  /** Column labels for the picker — the header row, or "Column N". */
  headers: string[];
  /** Data rows only; the header and anything above it are dropped. */
  data: string[][];
  settings: CsvSettings;
  dateAmbiguous: boolean;
  signMixed: boolean;
};

/** Required roles for any row to be read. */
export function hasRequiredColumns(c: ColumnMap): boolean {
  return c.date !== null && c.description !== null && c.amount !== null;
}

export function analyzeCsv(text: string): CsvAnalysis {
  const table = parseCsv(text);
  const headerRow = findHeaderRow(table);
  const width = Math.max(0, ...table.map((r) => r.length));
  const headers =
    headerRow >= 0
      ? Array.from({ length: width }, (_, i) => table[headerRow][i] || `Column ${i + 1}`)
      : Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
  const data = table.slice(headerRow + 1);
  const columns = guessFromContent(data, headerRow >= 0 ? detectColumns(headers) : emptyColumns());
  return { headers, data, ...detectFormats(data, columns) };
}

/**
 * Fill roles the headers didn't name by looking at the values instead — for
 * files with no header row, or headers like "When / What / How much". Only
 * empty roles are filled, and the user sees and can change every choice.
 */
function guessFromContent(data: string[][], found: ColumnMap): ColumnMap {
  const columns = { ...found };
  const sample = data.slice(0, 50);
  if (!sample.length) return columns;
  const width = Math.max(...sample.map((r) => r.length));
  const taken = () => new Set(Object.values(columns).filter((c): c is number => c !== null));
  const share = (col: number, test: (cell: string) => boolean) =>
    sample.filter((r) => test(r[col] ?? "")).length / sample.length;

  const pick = (test: (cell: string) => boolean): number | null => {
    const used = taken();
    for (let col = 0; col < width; col++) {
      if (!used.has(col) && share(col, test) >= 0.8) return col;
    }
    return null;
  };

  if (columns.date === null) columns.date = pick((c) => parseDateCell(c, "mdy") !== null || parseDateCell(c, "dmy") !== null);
  if (columns.amount === null) columns.amount = pick((c) => parseAmountCell(c) !== null);
  if (columns.description === null) {
    columns.description = pick((c) => c !== "" && parseAmountCell(c) === null && parseDateCell(c, "mdy") === null);
  }
  return columns;
}

/** Re-detect date order and sign after the user picks different columns. */
export function detectFormats(
  data: string[][],
  columns: ColumnMap
): { settings: CsvSettings; dateAmbiguous: boolean; signMixed: boolean } {
  const dates = columns.date === null ? [] : data.map((r) => r[columns.date!] ?? "");
  const amounts = columns.amount === null ? [] : data.map((r) => parseAmountCell(r[columns.amount!] ?? ""));
  const { order, ambiguous } = detectDateOrder(dates);
  const { sign, mixed } = detectSpendingSign(amounts);
  return { settings: { columns, dateOrder: order, spendingSign: sign }, dateAmbiguous: ambiguous, signMixed: mixed };
}

const emptyColumns = (): ColumnMap => ({ date: null, description: null, amount: null, moneyIn: null, source: null });

/** A row in the review table. Fields stay strings so half-typed values survive. */
export type DraftRow = {
  date: string;
  title: string;
  amount: string;
  /** This row's own source; null means "use the file's Spent From". */
  source?: StatementType | null;
  /** What the file said, when it couldn't be read — shown beside the row. */
  note?: string;
};

export type CsvSkippedRow = { date: string | null; title: string; amount: number; reason: "incoming" };

export function readCsvRows(
  data: string[][],
  settings: CsvSettings
): { rows: DraftRow[]; skipped: CsvSkippedRow[] } {
  const { columns, dateOrder, spendingSign } = settings;
  const rows: DraftRow[] = [];
  const skipped: CsvSkippedRow[] = [];
  if (!hasRequiredColumns(columns)) return { rows, skipped };

  const cell = (r: string[], col: number | null) => (col === null ? "" : (r[col] ?? "").trim());

  for (const r of data) {
    const dateRaw = cell(r, columns.date);
    // Undo the formula guard buildExportCsv adds.
    const title = cell(r, columns.description).replace(/^'(?=[=+\-@])/, "").slice(0, MAX_TITLE_LENGTH);
    const amountRaw = cell(r, columns.amount);
    const inRaw = cell(r, columns.moneyIn);
    if (!dateRaw && !title && !amountRaw && !inRaw) continue;

    const date = parseDateCell(dateRaw, dateOrder);
    const amount = parseAmountCell(amountRaw);
    const moneyIn = parseAmountCell(inRaw);

    if (amount !== null && amount !== 0) {
      const isSpending = spendingSign === "positive" ? amount > 0 : amount < 0;
      if (!isSpending) {
        skipped.push({ date, title, amount: Math.abs(amount), reason: "incoming" });
        continue;
      }
    } else if (moneyIn !== null && moneyIn !== 0) {
      // Debit/Credit layout: nothing in the spending column, something in money-in.
      skipped.push({ date, title, amount: Math.abs(moneyIn), reason: "incoming" });
      continue;
    }

    const notes: string[] = [];
    if (dateRaw && !date) notes.push(`date "${dateRaw}"`);
    if (amountRaw && amount === null) notes.push(`amount "${amountRaw}"`);

    rows.push({
      date: date ?? "",
      title,
      amount: amount ? Math.abs(amount).toFixed(2) : "",
      source: parseSourceCell(cell(r, columns.source)),
      ...(notes.length ? { note: `Couldn't read ${notes.join(" or ")}` } : {}),
    });
  }

  return { rows, skipped };
}
