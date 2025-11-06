// app/api/pdf_extraction/route.ts
import { NextRequest, NextResponse } from "next/server";
import pdfParse from "pdf-parse/lib/pdf-parse.js";

type ParsedTx = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  raw?: string;
};

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function normalizeAmount(raw: string): number | null {
  if (!raw) return null;
  let t = raw.replace(/[^\d\-,.()]/g, "").trim();
  const paren = /^\((.*)\)$/.exec(t);
  if (paren) t = "-" + paren[1];
  t = t.replace(/\s+/g, "");
  t = t.replace(/,/g, "");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function findAmountMatches(s: string) {
  const re = /-?\(?\d{1,3}(?:[,\d]*\d)?(?:\.\d{2})\)?/g;
  const out: { raw: string; index: number }[] = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    out.push({ raw: m[0], index: m.index });
  }
  return out;
}

function findDateTokens(s: string): string[] {
  const re = /(\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?:\s*\d{4})?)/ig;
  const out: string[] = [];
  let m;
  while ((m = re.exec(s)) !== null) out.push(m[1]);
  return out;
}

function resolvePartialDate(token: string | null, billingRange?: { start: Date; end: Date }): string | null {
  if (!token) return null;
  const parts = token.trim().split(/\s+/);
  const day = Number(parts[0]);
  const monStr = (parts[1] || "").slice(0,3).toLowerCase();
  let year = parts[2] ? Number(parts[2]) : null;
  if (!isFinite(day) || !(monStr in MONTHS)) return null;
  if (!year && billingRange) {
    const candidateYear = billingRange.start.getFullYear();
    const candidate = new Date(candidateYear, MONTHS[monStr]-1, day);
    const candidate2 = new Date(candidateYear + 1, MONTHS[monStr]-1, day);
    if (candidate >= billingRange.start && candidate <= billingRange.end) year = candidateYear;
    else if (candidate2 >= billingRange.start && candidate2 <= billingRange.end) year = candidateYear + 1;
    else year = candidateYear;
  }
  if (!year) year = new Date().getFullYear();
  const mm = MONTHS[monStr];
  return `${year}-${String(mm).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
}

/**
 * Clean text heuristics:
 *  - only parse the "Transactions" section (if present)
 *  - fix missing spaces between digits and month tokens
 *  - remove common header/footer lines
 */
function extractTransactionsText(fullText: string): string {
  let text = fullText;

  // If there's a "Transactions" header, start from there to avoid header totals.
  const txIdx = text.search(/\bTransactions\b/i);
  if (txIdx >= 0) {
    text = text.slice(txIdx);
  }

  // Normalize some weird concatenations:
  // e.g. "4 Aug5 Aug" -> "4 Aug 5 Aug", "4,837.835 Aug" -> "4,837.83 5 Aug"
  // Insert space between digit and month, and between month and digit
  text = text.replace(/(\d)(?=(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))/ig, "$1 ");
  text = text.replace(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?=(\d))/ig, "$1 ");
  // Some PDFs jam amounts and small tokens; collapse multiple spaces
  text = text.replace(/[ \t]+/g, " ");

  return text;
}

/**
 * Build candidate transaction blocks.
 * Heuristic: split to lines, accumulate until a line contains an amount OR a line looks like
 * a complete "merchant + amount + date tokens" on the same line.
 */
function buildBlocksFromText(text: string): string[] {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const blocks: string[] = [];
  let buffer: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Skip lines that are clearly not transactions
    if (/^Page\s*\d+/i.test(line) || /Statement of Account/i.test(line) || /Billing date/i.test(line)) {
      continue;
    }

    buffer.push(line);

    // If the current line contains an amount candidate, flush as a block
    const amountMatches = findAmountMatches(line);
    const containsAmount = amountMatches.length > 0;
    // also flush if next line contains amount (so blocks that have merchant line then amount line are grouped)
    const nextLine = lines[i + 1] ?? "";
    const nextHasAmount = nextLine ? findAmountMatches(nextLine).length > 0 : false;

    // if current or next line has amount -> flush this block including next line if next has amount
    if (containsAmount) {
      // if next line is purely numeric or contains date tokens, likely it's part of the same block,
      // but we flush current buffer (which includes current line already)
      blocks.push(buffer.join("\n"));
      buffer = [];
    } else if (nextHasAmount) {
      // include next line too then flush
      buffer.push(nextLine);
      blocks.push(buffer.join("\n"));
      buffer = [];
      i++; // skip next line since we consumed it
    } else {
      // continue collecting lines until an amount appears
    }
  }

  // leftover buffer: push if non-empty
  if (buffer.length) blocks.push(buffer.join("\n"));
  return blocks;
}

function extractBillingRange(text: string): { start: Date; end: Date } | undefined {
  const re = /(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+\d{4})?)\s*(?:to|-|–)\s*(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+\d{4})?)/i;
  const m = re.exec(text);
  if (!m) return undefined;
  const parse = (s: string) => {
    if (!/20\d{2}/.test(s)) {
      // append current year as fallback
      s = s + ` ${new Date().getFullYear()}`;
    }
    const d = new Date(s);
    return d;
  };
  try {
    const a = parse(m[1]);
    const b = parse(m[2]);
    if (isNaN(a.getTime()) || isNaN(b.getTime())) return undefined;
    return { start: a, end: b };
  } catch {
    return undefined;
  }
}

function parseBlocksToTransactions(blocks: string[], billingRange?: { start: Date; end: Date }): ParsedTx[] {
  const parsed: ParsedTx[] = [];
  for (const block of blocks) {
    // filter blocks that are clearly header/footer
    if (/^(Page|Statement of Account|Billing date|Maya Black Credit Card|Maya Black CC|Page \d+ of)/i.test(block)) continue;
    // remove lines that are just "PHP" or just an amount with "PHP" but no alpha characters
    if (!/[A-Za-z]/.test(block)) continue; // ignore pure-number lines

    const amounts = findAmountMatches(block);
    if (!amounts.length) continue; // must have amount to be transaction
    const chosenAmountRaw = amounts[amounts.length - 1].raw;
    const amount = chosenAmountRaw ? normalizeAmount(chosenAmountRaw) : null;

    // date tokens
    const dateTokens = findDateTokens(block);
    const txnToken = dateTokens.length >= 1 ? dateTokens[0] : null;
    const postToken = dateTokens.length >= 2 ? dateTokens[dateTokens.length-1] : (dateTokens.length === 1 ? dateTokens[0] : null);
    const date = txnToken ? resolvePartialDate(txnToken, billingRange) : null;
    const post = postToken ? resolvePartialDate(postToken, billingRange) : null;

    // build title: remove amount substrings and date tokens
    let title = block;
    for (const a of amounts) {
      title = title.replace(a.raw, " ");
    }
    for (const d of dateTokens) {
      title = title.replace(d, " ");
    }
    title = title.replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim();
    title = title.replace(/^\-+\s*/, "").replace(/\s*\-+$/, "");

    // filter out rows that became just "PHP" or empty
    if (!title || /^PHP$/i.test(title) || title.length < 2) continue;

    parsed.push({ raw: block, title, amount, date, post });
  }
  return parsed;
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as unknown as File;

    if (!file) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const data = await pdfParse(buffer);
    const text = data?.text ?? "";

    // Clean & isolate transactions text
    const txText = extractTransactionsText(text);
    const billingRange = extractBillingRange(text);
    const blocks = buildBlocksFromText(txText);
    const transactions = parseBlocksToTransactions(blocks, billingRange);

    return NextResponse.json({ text, transactions });
  } catch (err) {
    console.error("PDF parse error:", err);
    return NextResponse.json(
      { error: "Failed to parse PDF", details: (err as Error).message ?? String(err) },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return NextResponse.json({ message: "Use POST with a form-data 'file' field" });
}
