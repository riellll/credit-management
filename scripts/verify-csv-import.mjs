// Local-only regression check for CSV import. Runs inside a throwaway demo
// account, so it needs no seeded session and leaves nothing behind: the
// account and everything saved into it are deleted at the end.
//
//   node scripts/verify-csv-import.mjs [baseUrl] [--headed]
//
// Covers the template download, header and content-based column detection,
// Debit/Credit and signed-amount layouts, the column picker, editing / adding /
// removing rows, the save gate on invalid rows, the server-side row check, and
// duplicate re-imports.

import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const headed = process.argv.includes("--headed");

const results = [];
function check(name, passed, detail = "") {
  results.push({ name, passed });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

// ── Fixtures ───────────────────────────────────────────────────────────────
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "spendwise-csv-"));
const fixture = (name, text) => {
  const p = path.join(DIR, name);
  fs.writeFileSync(p, text);
  return p;
};
const F = {
  bankExport: fixture(
    "bank-export.csv",
    `Account Name,JUAN DELA CRUZ
Period,Feb 2026

Date and Time,Description,Reference No.,Debit,Credit,Balance
2026-02-03 08:12 PM,Transfer from BPI,123,,5000.00,5000.00
2026-02-04 12:01 PM,"Payment to MERALCO, INC.",124,"1,830.55",,3169.45
2026-02-05 09:00 AM,Buy load,125,99.00,,3070.45
`
  ),
  signed: fixture(
    "signed-ledger.csv",
    `Date,Details,Amount
02/03/2026,Salary,+25000.00
02/04/2026,SM Supermarket,-2340.10
02/14/2026,Valentines dinner,(1850.00)
02/15/2026,Grab,-245
`
  ),
  unknown: fixture("unknown-columns.csv", `a,b,c\nfoo,bar,baz\nqux,quux,corge\n`),
  fixMe: fixture(
    "fix-me.csv",
    `Date,Description,Amount
2026-03-01,Coffee,120
2026-02-30,Bad date,100
2026-03-02,,50
2026-03-03,No amount,abc
`
  ),
  bankSource: fixture(
    "bank-source.csv",
    `Date,Description,Amount,Spent From
2026-04-01,Rent,9000,Bank
2026-04-02,Market,350.25,Bank account
2026-04-03,Taho,25,GCash
`
  ),
  notes: fixture("notes.txt", "not a statement"),
};

// ── Browser ────────────────────────────────────────────────────────────────
const browser = await chromium.launch(headed ? { channel: "msedge", headless: false, slowMo: 250 } : {});
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(30_000);
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

const modal = page.locator("div.fixed.inset-0.z-50");
const found = async () => Number((await modal.getByText(/\d+ transactions? found/).innerText()).match(/\d+/)[0]);
const skippedCount = async () => {
  const panel = modal.getByText(/\d+ rows? not counted as spending/);
  return (await panel.count()) ? Number((await panel.innerText()).match(/\d+/)[0]) : 0;
};
const amounts = () =>
  modal.locator('input[id^="tx-amount-"]').evaluateAll((els) => els.map((el) => Number(el.value)));

async function readCsv(file) {
  await modal.locator('input[type="file"]').setInputFiles(file);
  await modal.getByRole("button", { name: "Read CSV" }).click();
  await modal.locator("#statement-source").waitFor();
}

async function save() {
  await modal.getByRole("button", { name: /^Save \d+ transaction/ }).click();
  return (await modal.getByText(/\d+ saved/).innerText()).trim();
}

async function statements() {
  return page.evaluate(async () => {
    const r = await fetch("/api/transactions", { cache: "no-store" });
    return (await r.json()).transactions ?? [];
  });
}

try {
  // ── 0. Demo account, open the upload window ──────────────────────────────
  await page.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await page.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });

  // The header button sits inside an animated (transformed) container, which
  // once trapped the fixed-position modal under the dashboard chart. A trial
  // click fails if anything else would receive the pointer.
  await page.getByRole("button", { name: /^upload$/i }).click();
  const reachable = await modal
    .getByRole("button", { name: "Cancel" })
    .click({ trial: true, timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  check("window opened from the header is clickable", reachable);
  await modal.getByRole("button", { name: "Cancel" }).click({ timeout: 5_000 }).catch(() => {});

  await page.getByRole("button", { name: /upload pdf \/ csv/i }).click();
  await modal.getByText("What files work").waitFor();
  check("upload window opens with the guide", true);

  // ── 1. Template download, then import it unchanged ───────────────────────
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    modal.getByRole("button", { name: /download csv template/i }).click(),
  ]);
  const templatePath = path.join(DIR, "spendwise-template.csv");
  await download.saveAs(templatePath);
  // Downloads carry a BOM so Excel reads them as UTF-8.
  const template = fs.readFileSync(templatePath, "utf8").replace(/^﻿/, "");
  check("template downloads", template.startsWith("Date,Description,Amount,Spent From"), download.suggestedFilename());

  await readCsv(templatePath);
  check("template reads 2 rows", (await found()) === 2, `${await found()} found`);
  check(
    "template columns detected from headers",
    (await modal.getByText(/Date: “Date” · Description: “Description” · Amount spent: “Amount” · Spent from: “Spent From”/).count()) === 1
  );
  check("statement name defaults to the file name", (await modal.locator("#statement-name").inputValue()) === "spendwise-template");
  const firstSave = await save();
  check("template saves", /^2 saved/.test(firstSave), firstSave);
  const templateStatements = (await statements()).filter((s) => s.transaction_name.startsWith("spendwise-template"));
  check(
    "template rows keep their own Spent From",
    templateStatements.map((s) => s.type).sort().join(",") === "cash,wallet",
    templateStatements.map((s) => `${s.transaction_name}=${s.type}`).join(", ")
  );

  // ── 2. Bank export: preamble, Debit/Credit, money in left out ─────────────
  await readCsv(F.bankExport);
  check("bank export: 2 spending rows", (await found()) === 2, `${await found()} found`);
  check("bank export: deposit set aside", (await skippedCount()) === 1);
  check("bank export: amounts read from Debit", JSON.stringify(await amounts()) === "[1830.55,99]", JSON.stringify(await amounts()));
  check("bank export: Credit mapped as money in", (await modal.getByText(/Money in: “Credit”/).count()) === 1);

  // ── 3. Signed ledger: majority sign is spending, and it can be flipped ────
  await readCsv(F.signed);
  check("signed: negatives read as spending", (await found()) === 3 && (await skippedCount()) === 1);
  await modal.locator("#csv-sign").selectOption("positive");
  check("signed: flipping makes the salary the only row", (await found()) === 1 && (await skippedCount()) === 3);

  // ── 4. Unrecognisable columns: picker opens, choices produce rows ─────────
  await readCsv(F.unknown);
  check("unknown: picker asks for columns", (await modal.getByText(/couldn.t tell which columns/).count()) === 1);
  check("unknown: no table until columns chosen", (await modal.getByText(/transactions? found/).count()) === 0);
  await modal.locator("#csv-col-date").selectOption("0");
  await modal.locator("#csv-col-description").selectOption("1");
  await modal.locator("#csv-col-amount").selectOption("2");
  check("unknown: rows appear once mapped", (await found()) === 2);
  check(
    "unknown: unreadable cells are flagged, not guessed",
    (await modal.getByText(/2 need fixing/).count()) === 1
  );

  // ── 5. Fix, remove and add rows; save is blocked until valid ──────────────
  await readCsv(F.fixMe);
  check("fix-me: 4 rows, 3 need fixing", (await found()) === 4 && (await modal.getByText(/3 need fixing/).count()) === 1);
  const saveBtn = modal.getByRole("button", { name: /Fix 3 rows to save/ });
  check("fix-me: save is blocked", (await saveBtn.count()) === 1 && (await saveBtn.isDisabled()));
  check("fix-me: unreadable date is explained", (await modal.getByText(/Couldn't read date "2026-02-30"/).count()) === 1);

  await modal.locator("#tx-date-1").fill("2026-02-28");
  await modal.locator("#tx-title-2").fill("Snack");
  await modal.getByRole("button", { name: "Remove transaction 4" }).click();
  await modal.getByRole("button", { name: "+ Add row" }).click();
  // A formula-looking description exercises the export's formula guard later.
  await modal.locator("#tx-title-3").fill("=1+1 Taxi");
  await modal.locator("#tx-amount-3").fill("1,300");
  await modal.locator("#tx-amount-3").press("Tab");
  check("fix-me: amount normalised on blur", (await modal.locator("#tx-amount-3").inputValue()) === "1300.00");
  check("fix-me: all rows valid", (await modal.getByText(/need fixing/).count()) === 0);

  await modal.locator("#statement-source").selectOption("cash");
  const fixSave = await save();
  check("fix-me: saves 4 rows", /^4 saved/.test(fixSave), fixSave);

  const saved = (await statements()).find((s) => s.transaction_name === "fix-me");
  const total = saved?.data.reduce((n, t) => n + t.amount, 0);
  check("fix-me: stored as cash", saved?.type === "cash", saved?.type);
  check("fix-me: stored total is 1,570.00", Math.abs((total ?? 0) - 1570) < 0.001, String(total));
  check(
    "fix-me: edited date was stored",
    saved?.data.some((t) => String(t.date).startsWith("2026-02-28")) ?? false
  );

  // ── 5b. "Bank" is its own source ─────────────────────────────────────────
  await readCsv(F.bankSource);
  const sources = await modal.locator('select[id^="tx-source-"]').evaluateAll((els) => els.map((el) => el.selectedOptions[0].text));
  check("Bank and Bank account are read as Bank account", sources.join() === "Bank account,Bank account,Wallet", sources.join());
  // The exports below come from this refresh.
  const refreshed = page.waitForResponse((r) => r.url().endsWith("/api/transactions") && r.request().method() === "GET");
  const bankSave = await save();
  await refreshed;
  check("bank rows save", /^3 saved/.test(bankSave), bankSave);

  // ── 6. Re-importing the template is caught as duplicates ──────────────────
  await readCsv(templatePath);
  const dupSave = await save();
  check("re-import reports duplicates", /2 already imported/.test(dupSave), dupSave);

  // ── 6b. Export → add a row → import: only the new row is saved ───────────
  await modal.getByText("Close", { exact: true }).click();
  const [sidebarExp] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /^export data$/i }).click(),
  ]);
  const sidebarPath = path.join(DIR, "sidebar-export.csv");
  await sidebarExp.saveAs(sidebarPath);

  await page.getByRole("button", { name: /upload pdf \/ csv/i }).click();
  const exportBtn = modal.getByRole("button", { name: /export my data/i });
  const savedRows = Number((await exportBtn.innerText()).replace(/,/g, "").match(/\d+/)[0]);
  const [exp] = await Promise.all([page.waitForEvent("download"), exportBtn.click()]);
  const exportPath = path.join(DIR, "export.csv");
  await exp.saveAs(exportPath);
  const stripBom = (t) => t.replace(/^\uFEFF/, "");
  const exported = stripBom(fs.readFileSync(exportPath, "utf8"));
  const exportLines = exported.trim().split(/\r?\n/);
  check("export uses the import format", exportLines[0] === "Date,Description,Amount,Spent From,Statement", exportLines[0]);
  check("export has every saved row", exportLines.length - 1 === savedRows, `${exportLines.length - 1} rows vs ${savedRows}`);
  check("export guards formula-like text", exported.includes("'=1+1 Taxi"));
  check("export writes Bank account", /^2026-04-01,Rent,9000\.00,Bank account,/m.test(exported));

  check(
    "sidebar Export Data gives the same file",
    stripBom(fs.readFileSync(sidebarPath, "utf8")) === exported
  );

  await readCsv(exportPath);
  check("export re-reads with a per-row Spent From", (await modal.locator("#tx-source-0").count()) === 1);
  check("export re-reads every row", (await found()) === savedRows, `${await found()} vs ${savedRows}`);
  check(
    "formula guard is stripped on import",
    (await modal.locator('input[id^="tx-title-"]').evaluateAll((els) => els.map((e) => e.value))).includes("=1+1 Taxi")
  );
  await modal.getByRole("button", { name: "+ Add row" }).click();
  await modal.locator(`#tx-title-${savedRows}`).fill("Added after export");
  await modal.locator(`#tx-amount-${savedRows}`).fill("77");
  const roundTrip = await save();
  check(
    "round trip saves only the new row",
    roundTrip === `1 saved · ${savedRows} already imported`,
    roundTrip
  );

  await readCsv(exportPath);
  const again = await save();
  check("importing the export unchanged saves nothing", again === `0 saved · ${savedRows} already imported`, again);

  // ── 7. Server rejects bad rows on its own ─────────────────────────────────
  const bad = await page.evaluate(async () => {
    const r = await fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactions: [{ date: "", title: "x", amount: 5 }], statement_type: "cash" }),
    });
    return { status: r.status, body: await r.json() };
  });
  check("server rejects a row with no date", bad.status === 400 && /Row 1: invalid date/.test(bad.body.error), bad.body.error);

  const zero = await page.evaluate(async () => {
    const r = await fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactions: [{ date: "2026-03-01", title: "x", amount: 0 }] }),
    });
    return r.status;
  });
  check("server rejects a ₱0 row", zero === 400, `HTTP ${zero}`);

  // ── 8. Other file types are refused up front ──────────────────────────────
  await modal.locator('input[type="file"]').setInputFiles(F.notes);
  check("non-PDF/CSV file is refused", (await modal.getByText("Choose a PDF statement or a CSV file.").count()) === 1);

  // ── 9. /reports exports use the same format ───────────────────────────────
  // They once built their own CSVs: no Spent From column, so a re-import filed
  // every card and cash row under the dropdown's source and saved it twice.
  await page.goto(`${BASE}/reports`, { waitUntil: "domcontentloaded" });
  const [allDl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /^export all$/i }).click(),
  ]);
  const allPath = path.join(DIR, "reports-all.csv");
  await allDl.saveAs(allPath);
  const allText = stripBom(fs.readFileSync(allPath, "utf8"));
  const allLines = allText.trim().split(/\r?\n/);
  const nowSaved = (await statements()).reduce((n, s) => n + s.data.length, 0);
  check("reports Export All uses the import format", allLines[0] === exportLines[0], allLines[0]);
  check("reports Export All has every row", allLines.length - 1 === nowSaved, `${allLines.length - 1} vs ${nowSaved}`);
  check("reports Export All guards formula-like text", allText.includes("'=1+1 Taxi"));

  const first = (await statements())[0];
  const [oneDl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /^export csv$/i }).first().click(),
  ]);
  const onePath = path.join(DIR, "reports-one.csv");
  await oneDl.saveAs(onePath);
  const oneLines = stripBom(fs.readFileSync(onePath, "utf8")).trim().split(/\r?\n/);
  check(
    "reports per-statement export uses the import format",
    oneLines[0] === exportLines[0] && oneLines.length - 1 === first.data.length,
    `${oneDl.suggestedFilename()}: ${oneLines.length - 1} rows vs ${first.data.length}`
  );

  check("no uncaught page errors", pageErrors.length === 0, pageErrors.join(" | "));
} catch (err) {
  check("run completed", false, String(err).split("\n")[0]);
} finally {
  // Delete the demo account and everything saved into it.
  const exit = await page.evaluate(async () => (await fetch("/api/demo/exit", { method: "POST" })).status).catch(() => 0);
  console.log(`\ndemo account ${exit === 200 ? "deleted" : `NOT deleted (HTTP ${exit})`}`);
  await browser.close();
  fs.rmSync(DIR, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.passed);
console.log(`${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
