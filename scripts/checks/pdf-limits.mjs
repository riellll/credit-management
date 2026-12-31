// Local-only check for reading PDFs: a small one is read every time, one with
// far more text or pages than a statement, or that takes too long, or with a page
// that cannot be read, is refused with a message, and the upload window explains an
// answer it cannot read and a lost connection. The PDFs are made up, in memory. The
// reading code is also loaded directly, which needs Node 22.18 or later. Runs in two
// throwaway demo accounts, so it needs no seeded session, and deletes them at the end.
//
//   node scripts/checks/pdf-limits.mjs [baseUrl]

import { registerHooks } from "node:module";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright";
import { makeSample } from "./samples/bank-statements.mjs";

const BASE = process.argv[2] ?? "http://localhost:3000";

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => (JSON.stringify(value) ?? "undefined").slice(0, 300);
const same = (name, got, want) => check(name, brief(got) === brief(want), `got ${brief(got)}, expected ${brief(want)}`);

const TOO_LONG = "This statement is too long to read at once. Download it again for a shorter period.";
const LINE_TOO_LONG = "This PDF has a line of text that is too long to read. Check that it is a bank statement, or import a CSV instead.";
const unreadable = (page) =>
  `Page ${page} of this PDF could not be read, so its transactions would be missing. Download the statement again, or import a CSV instead.`;
const OFFLINE = "Could not connect. Check your internet connection and try again.";
const GAVE_UP = "The server could not finish reading this file. Try a statement for a shorter period, or import a CSV instead.";
const [MAX_PAGES, MAX_TEXT, MAX_LINE] = [500, 500_000, 1000];

/** A PDF with these pages, each a list of lines. The text of the pages in `cut` stops halfway, and cannot be read. */
function makePdf(pages, cut = []) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [i, lines] of pages.entries()) {
    const text = lines.map((line, i) => `BT /F1 8 Tf 40 ${780 - i * 12} Td (${line}) Tj ET`).join("\n");
    let content = deflateSync(text).toString("latin1");
    if (cut.includes(i + 1)) content = content.slice(0, content.length / 2);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n${content}\nendstream`
    );
  }
  let out = "%PDF-1.4\n";
  const at = objects.map((object, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.join("")}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** The PDF without what describes these pages, so that they cannot be opened. The rest stays in its place. */
function withoutPages(pdf, pages) {
  let out = pdf.toString("latin1");
  for (const page of pages) {
    out = out.replace(new RegExp(`(\\n${2 + page * 2} 0 obj\\n)(<< /Type /Page .*)`), (_, start, body) => start + "null".padEnd(body.length));
  }
  return Buffer.from(out, "latin1");
}

const WALLET = makePdf([[
  "Maya Wallet", "Running Balance",
  "6 Jul 2026", "PurchasedA1B2C3D4E5F6", "-PHP 1,120.50PHP 980.25", "Pay with Wallet QR10:16:15 AM",
  "7 Jul 2026", "Cash InB1B2C3D4E5F6", "PHP 500.00PHP 1,480.25", "From Sample Bank9:01:02 PM",
]]);
const WALLET_ROWS = {
  transactions: [{ date: "2026-07-06", post: null, title: "Purchased — Pay with Wallet QR", amount: 1120.5 }],
  statementType: "wallet",
  skipped: [{ date: "2026-07-07", title: "Cash In — From Sample Bank", amount: 500, reason: "incoming" }],
};
const CARD = makePdf([[
  "Credit Card", "28 Jun 2026 to 27 Jul 2026", "Transactions",
  "SAMPLE STORE1,234.509 Jul10 Jul", "SAMPLE CAFE80.0011 Jul12 Jul", "BILL PAYMENT- 500.0013 Jul14 Jul",
]]);
const CARD_ROWS = {
  transactions: [
    { date: "2026-07-09", post: "2026-07-10", title: "SAMPLE STORE", amount: 1234.5 },
    { date: "2026-07-11", post: "2026-07-12", title: "SAMPLE CAFE", amount: 80 },
  ],
  statementType: "credit_card",
  skipped: [{ date: "2026-07-13", title: "BILL PAYMENT", amount: 500, reason: "payment" }],
};
// Three pages with a purchase on each, and the ways to damage some of them.
const THREE = [6, 7, 8].map((day) => [
  "Running Balance", `${day} Jul 2026`, `PurchasedA1B2C3D4E5F${day}`, `-PHP ${day}0.00PHP 980.25`, `Sample Shop ${day}10:16:15 AM`,
]);
const THREE_ROWS = [6, 7, 8].map((day) => ({ date: `2026-07-0${day}`, post: null, title: `Purchased — Sample Shop ${day}`, amount: day * 10 }));
const DAMAGE = {
  "whose text cannot be read": (pages, damaged) => makePdf(pages, damaged),
  "that cannot be opened": (pages, damaged) => withoutPages(makePdf(pages), damaged),
};
const blankPage = makePdf([THREE[0], [], THREE[1], THREE[2]]);
const pageOf = (lines, length) => Array(lines).fill("a ".repeat(length / 2));
const longPdf = (pages) => makePdf(Array(pages).fill(pageOf(50, 800)));
const manyPages = makePdf(Array(MAX_PAGES + 1).fill(["a"]));
const longLine = makePdf([["a".repeat(MAX_LINE + 1)]]);

// ── The reading code by itself ──────────────────────────────────────────────
async function readingCode() {
  // `@/` is the app's own alias for src/, which Node does not know. Nor does it
  // add the ".ts" that the app leaves out.
  const src = new URL("../../src/", import.meta.url);
  registerHooks({
    resolve(name, context, next) {
      const inApp = name.startsWith(".") && context.parentURL?.startsWith(src.href);
      const file = name.startsWith("@/") ? new URL(`${name.slice(2)}.ts`, src) : inApp ? new URL(`${name}.ts`, context.parentURL) : null;
      const found = next(file?.href ?? name, context);
      return found.url.startsWith(src.href) ? { ...found, format: "module-typescript" } : found;
    },
  });
  const { extractText, parseTransactions } = await import(new URL("services/pdf.service.ts", src).href);
  const { readBankStatement } = await import(new URL("services/statements/index.ts", src).href);
  const read = (pdf, deadline) => extractText(new File([pdf], "statement.pdf"), deadline);
  const result = (reading) => reading.then(() => "read", (error) => error.message);
  const outcome = (pdf) => result(read(pdf));
  const timed = async (run) => {
    const start = performance.now();
    await run();
    return Math.round(performance.now() - start);
  };

  check("The small PDFs are under 4 KB", Math.max(WALLET.length, CARD.length) < 4096);
  let right = 0;
  for (let i = 0; i < 60; i++) {
    const rows = await read(WALLET).then(parseTransactions, () => null);
    if (JSON.stringify(rows) === JSON.stringify(WALLET_ROWS)) right++;
  }
  same("A small PDF is read correctly, out of 60 times", right, 60);

  same("The most pages, filled with text up to the limit, are read", await outcome(makePdf(Array(MAX_PAGES).fill(pageOf(1, MAX_LINE - 2)))), "read");
  same("One page more is refused", await outcome(manyPages), TOO_LONG);
  same("The longest line is read", await outcome(makePdf([["a".repeat(MAX_LINE)]])), "read");
  same("One character more is refused", await outcome(longLine), LINE_TOO_LONG);
  same("Too much text on one page is refused", await outcome(makePdf([pageOf(630, 800)])), TOO_LONG);

  let messages = [];
  const [some, tenfold] = [longPdf(50), longPdf(500)];
  const short = await timed(async () => messages.push(await outcome(some)));
  const long = await timed(async () => messages.push(await outcome(tenfold)));
  same("Too much text is refused", messages, [TOO_LONG, TOO_LONG]);
  check("and the pages after it are not read", long < short * 3 + 300, `${short} ms, and ${long} ms with ten times the pages`);

  // A deadline that has passed, so that nothing has to wait for one. A bank
  // statement is read a second time, by where its text is.
  const bank = makeSample("gcash");
  const bankText = await read(bank);
  const second = (deadline) => result(readBankStatement(new Uint8Array(bank), bankText, deadline));
  same("With time left, both readings of a PDF finish", [await outcome(bank), await second()], ["read", "read"]);
  same("Past the deadline, both are refused", [await result(read(bank, 0)), await second(0)], [TOO_LONG, TOO_LONG]);

  // pdf.js also leaves the error of a page without a handler, which would end this script.
  process.on("unhandledRejection", (error) => {
    if (!/flate stream/.test(error?.message)) throw error;
  });
  same("Three good pages are read", parseTransactions(await read(makePdf(THREE))).transactions, THREE_ROWS);
  same("A blank page is not an error", parseTransactions(await read(blankPage)).transactions, THREE_ROWS);
  for (const [kind, damage] of Object.entries(DAMAGE)) {
    for (const damaged of [[1], [2], [3], [2, 3]]) {
      same(`A page ${kind} is refused: ${damaged.join(" and ")} of 3`, await outcome(damage(THREE, damaged)), unreadable(damaged[0]));
    }
    // The older messages win.
    const older = [
      await outcome(damage(Array(MAX_PAGES + 1).fill(["a"]), [1])),
      await outcome(damage([pageOf(630, 800), ["a"]], [2])),
      await result(read(damage(THREE, [3]), 0)),
    ];
    same(`With a page ${kind}, a PDF that is too long says so`, older, [TOO_LONG, TOO_LONG, TOO_LONG]);
    same("and so does one with a line that is too long", await outcome(damage([["a".repeat(MAX_LINE + 1)], ["a"]], [2])), LINE_TOO_LONG);
  }
  // Not for a page that cannot be opened, as pdf.js then opens none after it.
  same("A line that is too long, after a page that cannot be read, says so",
    await outcome(makePdf([["a"], ["a".repeat(MAX_LINE + 1)]], [1])), LINE_TOO_LONG);
  const [union, damagedUnion] = [makeSample("unionbank"), withoutPages(makeSample("unionbank"), [2])];
  same("A bank statement with a damaged page is refused", await outcome(damagedUnion), unreadable(2));
  same("and so is it by the reading of its table", await result(readBankStatement(new Uint8Array(damagedUnion), await read(union))), unreadable(2));
  same("and when only that is asked for", await result(readBankStatement(new Uint8Array(damagedUnion))), unreadable(2));

  // `fill` repeats the lines up to the most text that is read.
  const nbsp = "\u00a0";
  const wallet = "Running Balance\n-PHP 1.00\n";
  const [date, amounts] = ["6 Jul 2026", "-PHP 1.00PHP 1.00"];
  const spaced = (start, length) => `${start}${nbsp.repeat(length - start.length - 1)}x`;
  const fill = (lines) => `${lines.join("\n")}\n`.repeat(Math.floor((MAX_TEXT - 50) / (lines.join("\n").length + 1)));
  const KINDS = {
    "digits": (length) => ["1".repeat(length)],
    "digits with commas": (length) => ["1,".repeat(length / 2)],
    "letters after a wallet date": (length) => [date, ...Array(4).fill(`${"A".repeat(length - 1)}G`)],
    "spaces in a wallet's date": (length) => [spaced("6", length)],
    "spaces in a wallet's reference": (length) => [date, ...Array(4).fill(spaced("a", length))],
    "spaces in a wallet's amounts": (length) => [date, spaced("PHP", length)],
    "spaces in a wallet's details": (length) => [date, amounts, spaced("a", length)],
  };
  for (const [kind, lines] of Object.entries(KINDS)) {
    const start = kind.includes("wallet") ? wallet : "";
    const line = await timed(() => parseTransactions(start + lines(40_000).join("\n")));
    check(`A long line of ${kind} is quick`, line < 200, `${line} ms`);
    const full = await timed(() => parseTransactions(start + fill(lines(MAX_LINE))));
    check(`The most text, of ${kind}, is quick`, full < 2000, `${full} ms`);
  }
  // One row that never ends, as its amount is on the last line.
  const dates = await timed(() => parseTransactions(`${fill(["1 Jan"])}\n1.00`));
  check("The most text, of dates, is quick", dates < 2000, `${dates} ms`);
}

// ── The app ─────────────────────────────────────────────────────────────────
const browser = await chromium.launch();
const accounts = [];
const pageErrors = [];

async function demoAccount() {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.setDefaultTimeout(30_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await page.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });
  accounts.push(page);
  return page;
}

async function route() {
  const { request } = await demoAccount(); // allows 10 uploads a day, all used here
  async function send(buffer, name = "statement.pdf", mimeType = "application/pdf") {
    const response = await request.post(`${BASE}/api/upload`, { multipart: { file: { name, mimeType, buffer } } });
    return [response.status(), await response.json()];
  }
  const answers = [];
  for (let i = 0; i < 5; i++) answers.push(await send(CARD));
  same("Upload: a small PDF is read correctly, out of 5 times",
    answers.filter((answer) => JSON.stringify(answer) === JSON.stringify([200, CARD_ROWS])).length, 5);
  same("Upload: a broken PDF", await send(Buffer.from("%PDF-1.4\nnot really a PDF")), [500, { error: "Failed to parse PDF" }]);
  for (const [kind, damage] of Object.entries(DAMAGE)) {
    same(`Upload: a page ${kind}`, await send(damage(THREE, [2])), [422, { error: unreadable(2) }]);
  }
  same("Upload: a bank statement with a damaged page", await send(withoutPages(makeSample("unionbank"), [2])), [422, { error: unreadable(2) }]);
  same("Upload: a text file", await send(Buffer.from("a"), "statement.txt", "text/plain"), [415, { error: "Only PDF files are supported" }]);
}

async function uploadWindow() {
  const page = await demoAccount();
  const modal = page.locator("div.fixed.inset-0.z-50");
  await page.getByRole("button", { name: /upload pdf \/ csv/i }).click();
  /** Uploads a PDF, and returns the status, if there was an answer, and whether the window shows the message. */
  async function upload(buffer, message) {
    await modal.locator('input[type="file"]').setInputFiles({ name: "statement.pdf", mimeType: "application/pdf", buffer });
    const sent = page.waitForRequest((r) => r.url().endsWith("/api/upload"));
    await modal.getByRole("button", { name: "Parse PDF" }).click();
    const status = (await (await sent).response())?.status() ?? null;
    return [status, await modal.getByText(message, { exact: true }).waitFor({ timeout: 8_000 }).then(() => true, () => false)];
  }
  same("Window: too much text", await upload(longPdf(50), TOO_LONG), [422, true]);
  same("Window: too many pages", await upload(manyPages, TOO_LONG), [422, true]);
  same("Window: a line that is too long", await upload(longLine, LINE_TOO_LONG), [422, true]);
  same("Window: a blank page", await upload(blankPage, "3 transactions found"), [200, true]);
  same("Window: a damaged page", await upload(makePdf(THREE, [2]), unreadable(2)), [422, true]);
  same("and no rows to save", await modal.getByText(/transactions? found|^Save /).count(), 0);
  await page.route("**/api/upload", (r) => r.fulfill({ status: 504, contentType: "text/html", body: "<html><body>Gateway Timeout</body></html>" }));
  same("Window: an answer that is not from the app", await upload(CARD, GAVE_UP), [504, true]);
  await page.unroute("**/api/upload");
  await page.route("**/api/upload", (r) => r.abort("connectionreset"));
  same("Window: a lost connection", await upload(CARD, OFFLINE), [null, true]);
}

try {
  const part = (name, run) => run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
  await part("The reading code", readingCode); // by itself, as it is timed
  await Promise.all([part("Upload", route), part("Window", uploadWindow)]);
  same("No page errors", pageErrors, []);
} finally {
  const removed = await Promise.all(accounts.map((page) =>
    page.evaluate(async () => (await fetch("/api/demo/exit", { method: "POST" })).ok).catch(() => false)));
  check("The demo accounts are deleted", removed.length === 2 && removed.every(Boolean));
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
