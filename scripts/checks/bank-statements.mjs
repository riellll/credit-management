// Local-only check for GCash, BPI and UnionBank statements: made-up PDFs, from
// ./samples/bank-statements.mjs, are uploaded in the browser. Every row has the
// right date, description and amount, rows are checked against the printed
// balances, possible transfers are marked, and saved rows count as "Bank
// account" on every page. Runs in three throwaway demo accounts, so it needs no
// seeded session, and deletes them at the end.
//
//   node scripts/checks/bank-statements.mjs [baseUrl] [--shots <folder>]

import { chromium } from "playwright";
import { makeSample, STATEMENTS } from "./samples/bank-statements.mjs";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const same = (name, got, want) => {
  const [a, b] = [got, want].map((value) => JSON.stringify(value));
  check(name, a === b, `got ${a}, expected ${b}`);
};

// What each sample must show, in the order of the statement. UnionBank prints
// the newest first. A * marks a row that may be a move between own accounts.
const EXPECTED = {
  gcash: {
    source: "wallet",
    spending: [
      "2026-11-03 | Payment to Sample Grocery | 1284.50",
      "2026-11-05 | Buy Load Transaction for 09000000000 | 100.00",
      "2026-11-07 | Bills Payment to Sample Electric | 2316.75",
      "2026-11-12 | Payment to Sample Food Delivery | 389.00",
      "2026-11-15 | Bills Payment to Sample Water | 412.30",
      "2026-11-16 | Transfer from 09000000000 to 09000000002 | 800.00 *",
      "2026-11-22 | Payment to Sample Online Shop | 1149.00",
      "2026-11-25 | Bills Payment to Sample Internet | 1699.00",
      "2026-11-28 | Payment to Sample Pharmacy | 276.40",
    ],
    total: 8426.95,
    received: [
      "2026-11-02 · Received GCash from BPI Sample with account ending in 0000 invno:00000000SAMPLE0000001 · ₱5,000.00 (incoming)",
      "2026-11-10 · Transfer from 09000000001 to 09000000000 · ₱1,500.00 (incoming)",
      "2026-11-20 · Received GCash from Sample Bank Two with account ending in 0001 invno:00000000SAMPLE0000002 · ₱3,000.00 (incoming)",
    ],
    says: "All 12 rows, money received included, match the balances printed on the statement.",
  },
  bpi: {
    source: "bank",
    spending: [
      "2026-11-02 | Funds Transfer SAMPLE TO: E-WALLET | 5000.00 *",
      "2026-11-03 | ATM Withdrawal SAMPLE ATM | 5000.00 *",
      "2026-11-08 | Bills Payment SAMPLE BILLER | 3240.00",
      "2026-11-21 | Debit Purchase SAMPLE STORE | 2875.60",
    ],
    total: 16115.6,
    received: [
      "2026-11-13 · Payroll Credit SAMPLE EMPLOYER · ₱24,500.00 (incoming)",
      "2026-11-30 · INTEREST EARNED · ₱2.15 (incoming)",
    ],
    says: "All 6 rows, money received included, match the balances printed on the statement.",
  },
  unionbank: {
    source: "bank",
    spending: [
      "2026-11-27 | POS00 00000000000000000002 | 2000.00",
      "2026-11-20 | Fund Transfer Sample - 0x000x0x---0x000 | 3000.00 *",
      "2026-11-19 | SAMPLE ATM CASH WITHDRAW | 4000.00 *",
      "2026-11-17 | POS00 00000000000000000001 | 1645.75",
      "2026-11-12 | OUTWARD REMITTANCE VIA PCHC | 12500.00 *",
      "2026-11-06 | Bills Payment Sample Biller | 1899.00",
    ],
    total: 25044.75,
    received: [
      "2026-11-24 · Received from Sample Client REF 000002 · ₱9,500.00 (incoming)",
      "2026-11-09 · Received from Sample Client REF 000001 · ₱18,000.00 (incoming)",
    ],
    says: "7 of 8 rows match the balances printed on the statement, money received included. The oldest row has no earlier balance to check against.",
  },
};
const MISMATCH = "Does not match the printed balance";
const TRANSFER = "May be a move between your own accounts";

const browser = await chromium.launch();
const pageErrors = [];
const accounts = [];

async function open(options) {
  const page = await (await browser.newContext(options)).newPage();
  page.setDefaultTimeout(30_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  return page;
}
async function demoAccount() {
  const page = await open({ viewport: { width: 1280, height: 900 } });
  await page.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await page.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });
  accounts.push(page);
  return page;
}

// ── The upload window ───────────────────────────────────────────────────────
function uploadOn(page) {
  const modal = page.locator("div.fixed.inset-0.z-50");
  /** Uploads a PDF and returns the server's answer, once the window shows it. */
  async function upload(buffer, name = "statement.pdf") {
    if (!(await modal.count())) {
      await page.goto(BASE, { waitUntil: "domcontentloaded" });
      if (page.viewportSize().width < 1024) await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("button", { name: /upload pdf \/ csv/i }).click();
    }
    await modal.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/pdf", buffer });
    const answered = page.waitForResponse((r) => r.url().endsWith("/api/upload"));
    await modal.getByRole("button", { name: "Parse PDF" }).click();
    const response = await answered;
    await modal.locator("#statement-source").or(modal.locator('[role="status"] p')).first().waitFor();
    return response;
  }
  /** The review table, as in EXPECTED. A ! marks a row that does not match its balance. */
  const spending = () =>
    modal.locator('input[id^="tx-date-"]').evaluateAll((dates, [mismatch, transfer]) =>
      dates.map((date) => {
        const cells = date.parentElement;
        const [title, amount] = ["title", "amount"].map((part) => cells.querySelector(`input[id^="tx-${part}-"]`).value);
        const notes = cells.parentElement.innerText;
        return `${date.value} | ${title} | ${amount}${notes.includes(transfer) ? " *" : ""}${notes.includes(mismatch) ? " !" : ""}`;
      }), [MISMATCH, TRANSFER]);
  /** The green tick, which says that every checked row matched. */
  const ticked = async () => (await modal.locator(".lucide-circle-check").count()) === 1;
  const received = async () => (await modal.locator("p").allInnerTexts()).filter((text) => / \((incoming|payment|refund)\)/.test(text));
  const source = () => modal.locator("#statement-source").inputValue();
  const says = (text) => modal.getByText(text).first().waitFor({ timeout: 8_000 }).then(() => true, () => false);
  async function save() {
    await modal.getByRole("button", { name: /^Save \d+ transaction/ }).click();
    return (await modal.getByText(/^\d+ saved/).innerText()).trim();
  }
  return { modal, upload, spending, received, source, says, ticked, save };
}

const sum = (rows) => Math.round(rows.reduce((total, row) => total + Number(row.split(" | ")[2].split(" ")[0]), 0) * 100) / 100;
const shot = async (page, name) => shots && (await page.screenshot({ path: `${shots}/${name}.png` }));

/** Each sample as printed, then saved, and uploaded again. */
async function samples() {
  const page = await demoAccount();
  const { modal, upload, spending, received, source, says, ticked, save } = uploadOn(page);
  const api = `${BASE}/api/transactions`;
  const { transactions } = await (await page.request.get(api)).json();
  for (const s of transactions) await page.request.delete(api, { data: { type: "statement", statement_id: s.id } });

  for (const [bank, expected] of Object.entries(EXPECTED)) {
    const response = await upload(makeSample(bank));
    const rows = await spending();
    same(`${bank}: the spending, with possible transfers marked`, rows, expected.spending);
    same(`${bank}: adds up`, sum(rows), expected.total);
    same(`${bank}: money received is not counted`, await received(), expected.received);
    same(`${bank}: Spent From`, await source(), expected.source);
    check(`${bank}: says the rows match the printed balances, with a tick`, (await says(expected.says)) && (await ticked()));
    const marked = expected.spending.filter((row) => row.endsWith("*")).length;
    check(`${bank}: says how many may be transfers, and why it matters`, await says(new RegExp(`^${marked} rows? may be .*between your own accounts.*counts the money twice`)));
    const body = await response.text();
    check(`${bank}: the answer is not cached and has only the rows`, /no-store/.test(response.headers()["cache-control"]) && !/MADE-UP|balance"|reference/i.test(body));
    same(`${bank}: saves`, await save(), `${expected.spending.length} saved`);
    same(`${bank}: once saved, no advice to remove rows`, await modal.getByText(/counts the money twice/).count(), 0);
  }
  await upload(makeSample("unionbank"));
  same("The same file again saves nothing", await save(), "0 saved · 6 already imported");

  // With these the spending comes to 51,000: 1,000 on a card, 41,160.35 from a bank account, 8,426.95 from a wallet and 412.70 in cash.
  for (const [type, date, amount] of [["credit_card", "2026-11-27", 1000], ["cash", "2026-11-24", 412.7]]) {
    const saved = await page.request.post(api, { data: { transaction_name: "Check", statement_type: type, transactions: [{ date, title: "Check", amount }] } });
    if (!saved.ok()) throw new Error(`could not add a row: ${saved.status()}`);
  }
  await totals(page);
  const storageState = await page.context().storageState();
  await Promise.all(["light", "dark"].map((theme) => phone(storageState, theme)));
}

// ── The other pages ─────────────────────────────────────────────────────────
async function totals(page) {
  const main = page.locator("main");
  /** The figure right after a label. */
  const figure = (label) => main.locator(`xpath=.//*[normalize-space()="${label}"]/following-sibling::*[1]`).first().innerText();
  const card = (label) => main.getByText(label, { exact: true }).locator("xpath=../following-sibling::p[1]").innerText();

  await page.goto(`${BASE}/transactions`, { waitUntil: "domcontentloaded" });
  await main.getByText("21 results").waitFor();
  same("Transactions: the parts add up to the total",
    [await figure("Total Spend"), await figure("On Credit Card"), await figure("Bank, Wallet & Cash")], ["₱51.0K", "₱1.0K", "₱50.0K"]);
  await main.getByRole("button", { name: "Bank account", exact: true }).click();
  await main.getByText("10 results").waitFor();
  same("Transactions: the Bank account button shows only those rows, under that name",
    [...new Set(await main.locator("tbody tr td:nth-child(5)").allInnerTexts())], ["Bank account"]);

  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await main.getByText("Own Funds", { exact: true }).waitFor();
  same("Dashboard: the split by source", await Promise.all(["Bank, Wallet & Cash", "Bank account", "Wallet", "Cash"].map(figure)), ["98%", "81%", "17%", "1%"]);
  const bars = await main.locator('[title*="₱"]').evaluateAll((els) => els.map((el) => el.title).filter((title) => !title.endsWith("₱0")));
  same("Dashboard: the week counts bank rows", bars,
    ["Bank, wallet & cash: ₱413", "Bank, wallet & cash: ₱1699", "Credit card: ₱1000", "Bank, wallet & cash: ₱2000", "Bank, wallet & cash: ₱276"]);
  check("Dashboard: the table names the source", (await main.locator("tbody").getByText("Bank account", { exact: true }).count()) === 10);

  await page.goto(`${BASE}/analytics`, { waitUntil: "domcontentloaded" });
  await main.locator('[title*="credit card: "]').first().waitFor({ state: "attached" });
  const month = () => main.locator('[title^="Nov 2026"]').evaluateAll((els) => els.map((el) => el.title));
  same("Analytics: the parts add up to the total", [await card("Total Spend"), ...(await month())],
    ["₱51.0K", "Nov 2026 credit card: ₱1.0K", "Nov 2026 bank, wallet & cash: ₱50.0K"]);
  const only = {};
  for (const name of ["Credit card", "Bank account", "Wallet", "Cash"]) {
    await main.getByRole("button", { name, exact: true }).click();
    only[name] = await card("Total Spend");
  }
  same("Analytics: each source by itself", only, { "Credit card": "₱1.0K", "Bank account": "₱41.2K", Wallet: "₱8.4K", Cash: "₱413" });
}

// ── On a phone ──────────────────────────────────────────────────────────────
/** What scrolls sideways, other than the tables on Transactions and the dashboard, which are meant to. */
const sideways = (page) =>
  page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll("body *")]
      .filter((el) => el.scrollWidth > el.clientWidth + 1 && (el === document.documentElement || /auto|scroll/.test(getComputedStyle(el).overflowX)))
      .filter((el) => !el.matches(".overflow-x-auto"))
      .map((el) => `${el.tagName}.${el.className}`.slice(0, 60)));

async function phone(storageState, theme) {
  const page = await open({ storageState, viewport: { width: 375, height: 780 } });
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const at = `375px, ${theme}`;
  const { modal, upload } = uploadOn(page);
  await upload(makeSample("gcash", { printed: { 5: -398900 } }));
  same(`${at}: the upload window has no sideways scroll`, await sideways(page), []);
  const title = await modal.locator("#tx-title-0").boundingBox();
  check(`${at}: a description has room to be read`, title.width > 200, `${title.width}px wide`);
  await shot(page, `upload-top-${theme}`);
  await modal.getByText(MISMATCH).last().scrollIntoViewIfNeeded();
  await shot(page, `upload-rows-${theme}`);
  for (const [path, ready] of [["/", "Own Funds"], ["/transactions", "21 results"], ["/analytics", "Monthly Overview"]]) {
    await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
    await page.locator("main").getByText(ready, { exact: true }).waitFor();
    await page.waitForTimeout(1200); // the cards slide in
    same(`${at}: ${path} has no sideways scroll`, await sideways(page), []);
    await shot(page, `${path.slice(1) || "dashboard"}-${theme}`);
    if (path === "/") {
      await page.getByText("Own Funds", { exact: true }).scrollIntoViewIfNeeded();
      await shot(page, `dashboard-split-${theme}`);
    }
  }
  await page.context().close();
}

// ── When something is wrong with the file ───────────────────────────────────
async function troubles() {
  const page = await demoAccount();
  const { modal, upload, spending, received, says, ticked } = uploadOn(page);

  // Two changed amounts, and GCash's own wording for a transfer to a bank.
  const { rows, ...rest } = STATEMENTS.gcash;
  const sent = rows.map((row, i) => (i === 3 ? [row[0], "Sent GCash to Sample Bank with account ending in 0002", row[2]] : row));
  await upload(makeSample("gcash", { data: { ...rest, rows: sent }, printed: { 1: -228450, 5: -398900 } }));
  const changed = [...EXPECTED.gcash.spending];
  changed[0] = "2026-11-03 | Payment to Sample Grocery | 2284.50 !";
  changed[2] = "2026-11-07 | Sent GCash to Sample Bank with account ending in 0002 | 2316.75 *";
  changed[3] = "2026-11-12 | Payment to Sample Food Delivery | 3989.00 !";
  same("Changed amounts: those rows are marked and stay in the list", await spending(), changed);
  check("and the window says so", await says("2 of 12 rows do not match the balances printed on the statement. Compare the marked rows with it. A row may also be missing."));
  await modal.locator("#tx-title-2").fill("Sent to savings");
  await modal.locator("#tx-amount-3").fill("389.00");
  same("Correcting the amount clears its mark, and a new description keeps the transfer mark", (await spending()).slice(2, 4),
    ["2026-11-07 | Sent to savings | 2316.75 *", "2026-11-12 | Payment to Sample Food Delivery | 389.00"]);
  check("and the window counts the one still marked", await says("1 of 12 rows does not match the balances printed on the statement. Compare the marked row with it."));
  await modal.getByRole("button", { name: "Remove transaction 1", exact: true }).click();
  check("With none left, it says so without a tick", (await says("2 rows did not match the balances printed on the statement. You have changed or removed them.")) && !(await ticked()));

  await upload(makeSample("unionbank", { printed: { 1: 1900000 } }));
  same("A changed amount in money received is marked too", (await received()).filter((row) => row.includes(MISMATCH)).map((row) => row.slice(0, 10)), ["2026-11-09"]);

  await upload(makeSample("bpi", { omit: 5 }));
  check("Without its last row, the closing balance shows that one is missing", await says("A row may be missing or misread."));

  for (const bank of Object.keys(EXPECTED)) {
    await upload(makeSample(bank, { headings: false }));
    same(`${bank} without column headings: nothing found, and no guessed rows`,
      [await says("No transactions found in this file."), await spending(), await received()], [true, [], []]);
  }
  const broken = await upload(Buffer.from("%PDF-1.4\nnot really a PDF"));
  check("A broken PDF gives an error message", broken.status() === 500 && (await says("Failed to parse PDF")));

  await upload(makeSample("bpi", { data: {
    open: 1000000,
    period: "DEC 15, 2026 - JAN 14, 2027",
    rows: [["Dec 15", "Bills Payment", -10000], ["Dec 31", "Debit Purchase", -20000], ["Jan 01", "Debit Purchase", -30000], ["Jan 14", "INTEREST EARNED", 100]],
  } }));
  same("BPI, December to January: each row is in the right year", [await spending(), await received()],
    [["2026-12-15 | Bills Payment | 100.00", "2026-12-31 | Debit Purchase | 200.00", "2027-01-01 | Debit Purchase | 300.00"], ["2027-01-14 · INTEREST EARNED · ₱1.00 (incoming)"]]);
}

/** Rows that cannot be read, a statement with one row, and one that is far too long. */
async function limits() {
  const page = await demoAccount();
  const { upload, spending, received, says, ticked } = uploadOn(page);
  const missing = () => says("A row may be missing or misread. Compare this list with the statement.");

  // The letter O, and an amount without digits.
  for (const [amount, name] of [["3,24O.00", "an unreadable amount"], [",,,.00", "an amount without digits"]]) {
    await upload(makeSample("bpi", { printed: { 2: amount } }));
    same(`A row in the middle with ${name}: the others are right and not marked`, [await spending(), await received()],
      [EXPECTED.bpi.spending.filter((row) => !row.includes("BILLER")), EXPECTED.bpi.received]);
    check("and the window says that one is missing, without a tick", (await missing()) && !(await ticked()));
  }
  // UnionBank prints no closing balance to give this one away.
  const { rows, ...rest } = STATEMENTS.unionbank;
  await upload(makeSample("unionbank", { data: { ...rest, rows: rows.map((row, i) => (i === 7 ? ["11-27-26", ...row.slice(1)] : row)) } }));
  check("The newest row with an unreadable date: the window says that one is missing", (await missing()) && (await spending()).length === 5);

  await upload(makeSample("bpi", { data: { ...STATEMENTS.bpi, rows: STATEMENTS.bpi.rows.slice(2, 3) } }));
  check("A statement with one row", (await says("The row matches the balances printed on the statement.")) && (await ticked()));

  const long = "This statement is too long to read at once. Download it again for a shorter period.";
  const many = Array.from({ length: 5100 }, (_, i) => rows[i % rows.length]);
  for (const [name, sample] of [["5,100 rows", makeSample("unionbank", { data: { ...rest, open: 1e10, rows: many } })], ["over 500 pages", makeSample("bpi", { empty: 500 })]]) {
    const response = await upload(sample);
    check(`A statement with ${name} is refused, and says what to do`, response.status() === 422 && (await says(long)));
  }
}

try {
  const part = (name, run) => run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
  await Promise.all([part("The samples", samples), part("Troubles", troubles), part("Limits", limits)]);
  same("No page errors", pageErrors, []);
} finally {
  const removed = await Promise.all(accounts.map((page) =>
    page.evaluate(async () => (await fetch("/api/demo/exit", { method: "POST" })).ok).catch(() => false)));
  check("The demo accounts are deleted", removed.length === 3 && removed.every(Boolean));
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
