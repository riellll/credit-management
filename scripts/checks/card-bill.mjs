// Local-only check for a credit card bill paid from a wallet or a bank account.
// The purchases are already counted, so the upload window asks whether to take
// the payment out of the spending: whichever statement comes first, for PDF and
// CSV, and only for a real match. Nothing goes without a press, and a comparison
// that fails does not fail the import. Runs in throwaway demo accounts, so it
// needs no seeded session, and deletes them at the end.
//
// Card payments are never shown, so the lines that count them, and the one that
// breaks the comparison, use the local database, which it finds in .env.local.
// They only touch accounts made here, and are skipped without one.
//
//   node scripts/checks/card-bill.mjs [baseUrl] [--shots <folder>]

import fs from "node:fs";
import http from "node:http";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";
import { CARD, cardPdf, walletPdf } from "./samples/maya-statements.mjs";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const API = `${BASE}/api/transactions`;

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => (JSON.stringify(value) ?? "undefined").slice(0, 300);
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)}, expected ${brief(want)}`);

const browser = await chromium.launch();
const accounts = [];
const pageErrors = [];

/** A demo account without its sample data, and what it can do through the app's own routes. */
async function demoAccount(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  const { request } = context;
  const headers = { origin: BASE };
  const signIn = await request.post(`${BASE}/api/auth/sign-in/anonymous`, { data: {}, headers });
  if (!signIn.ok()) throw new Error(`no demo account: ${signIn.status()}`);
  accounts.push(request);
  const statements = async () => (await (await request.get(API)).json()).transactions;
  const remove = (id) => request.delete(API, { data: { type: "statement", statement_id: id } });
  const post = async (data) => {
    const response = await request.post(API, { data, timeout: 60_000, maxRetries: 2 });
    return [response.status(), await response.json()];
  };
  await Promise.all((await statements()).map((s) => remove(s.id)));
  return {
    context, statements, remove, post,
    id: (await signIn.json()).user.id,
    end: async () => (await request.post(`${BASE}/api/demo/exit`, { headers })).ok(),
    cookie: async () => (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; "),
    /** Every stored row, as "date amount source". */
    rows: async () => (await statements()).flatMap((s) => s.data).map((t) => `${t.date} ${t.amount} ${t.type}`).sort(),
    /** Saves [date, amount] rows, or card payments, and returns what the app would ask about. */
    save: async (statement_type, rows, payments = []) => {
      const [status, body] = await post({
        statement_type,
        transactions: rows.map(([date, amount]) => ({ date, amount, title: "Check" })),
        ...(statement_type === "credit_card" && { card_payments: payments.map(([date, amount]) => ({ date, amount })) }),
      });
      if (status !== 201) throw new Error(`could not save: ${status} ${brief(body)}`);
      return body.card_bills.map((b) => `${b.count} × ${b.amount} on ${b.date}: ${b.rows.map((r) => `${r.date} ${r.type}`).join(", ")}`);
    },
  };
}

// ── The upload window ───────────────────────────────────────────────────────
async function uploadOn({ context }, theme = "light") {
  const page = await context.newPage();
  page.setDefaultTimeout(30_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  if (page.viewportSize().width < 1024) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: /upload pdf \/ csv/i }).click();
  const modal = page.locator("div.fixed.inset-0.z-50");
  const question = modal.getByRole("region", { name: /pay your credit card bill\?$|^Card bill checked$/ });

  /** Imports a PDF, or a CSV given as text, and returns what the window then says at the bottom. */
  async function importFile(file, until = /^\d.* saved/) {
    const csv = typeof file === "string";
    await modal.locator('input[type="file"]').setInputFiles({
      name: csv ? "rows.csv" : "statement.pdf", mimeType: csv ? "text/csv" : "application/pdf", buffer: Buffer.from(file),
    });
    await modal.getByRole("button", { name: csv ? "Read CSV" : "Parse PDF" }).click();
    await modal.getByRole("button", { name: /^Save \d/ }).click();
    const footer = modal.getByRole("status").last(); // the question is above it
    await footer.getByText(until).waitFor();
    return footer.innerText();
  }
  const button = (name, n = 0) => question.getByRole("button", { name, exact: true }).nth(n);
  /** The question as text, one line for each part, or null when there is none. */
  const asked = async () => ((await question.count()) ? (await question.innerText()).split("\n").filter(Boolean) : null);
  const says = (text) => modal.getByText(text, { exact: true }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  return { page, modal, question, importFile, button, asked, says };
}
const BILL = "14 Nov 2026 · Paid bill — Pay with PayMaya Wallet Bills Pay · ₱5,000.00 from your wallet";
const ONE = "Did this pay your credit card bill?";
const SEVERAL = "Did any of these pay your credit card bill?";
const why = (amount, date) => `Your card statement shows a payment of ${amount} on ${date}. If the card purchases it paid for are saved here too, this money is counted twice.`;
const QUESTION = [ONE, BILL, why("₱5,000.00", "15 Nov 2026"), "Remove from spending", "Keep"];
const CARD_ROWS = ["2026-11-02 3200 credit_card", "2026-11-06 1800 credit_card"];
const WALLET_ROWS = ["2026-11-10 1000 wallet", "2026-11-14 5000 wallet"];
const all = (...rows) => rows.flat().sort();

async function cardFirst() {
  const account = await demoAccount();
  const { page, importFile, asked, button, says } = await uploadOn(account);
  /** The dashboard's total, which can change a moment after the rows do. */
  const total = (text) => page.locator("main").getByText(text, { exact: true }).first().waitFor({ state: "attached", timeout: 10_000 }).then(() => true, () => false);

  same("Card first: saved without a question", [await importFile(cardPdf()), await asked()], ["2 saved", null]);
  same("Its payment is not spending", await account.rows(), CARD_ROWS);
  check("nor in the dashboard total", await total("₱5.0K"));
  same("Then the wallet: the window asks about the right row", [await importFile(walletPdf()), await asked()], ["2 saved", QUESTION]);
  if (shots) await page.screenshot({ path: `${shots}/question.png` });
  same("The question has keyboard focus", await page.evaluate(() => document.activeElement.textContent), ONE);
  same("Nothing is removed before a press", [await account.rows(), await total("₱11.0K")], [all(CARD_ROWS, WALLET_ROWS), true]);

  await button("Remove from spending").click();
  check("Remove: the window says so", await says("Removed from spending."));
  same("and no longer asks", (await asked())?.[0], "Card bill checked");
  same("and only that row is gone, also from the dashboard total", [await account.rows(), await total("₱6.0K")], [all(CARD_ROWS, WALLET_ROWS[0]), true]);

  same("The wallet again: the row that comes back is asked about", [await importFile(walletPdf()), await asked()], ["1 saved · 1 already imported", QUESTION]);
}

async function walletFirst() {
  const account = await demoAccount();
  const { page, modal, question, importFile, asked, button, says } = await uploadOn(account);
  // What the app stored before it kept payments: the purchases only.
  await account.post({
    statement_type: "credit_card",
    transactions: CARD.filter((row) => row[2] > 0).map(([date, title, centavos]) => ({ date, title, amount: centavos / 100 })),
  });
  const [old] = await account.statements();
  same("Wallet after an old card import: no question", [await importFile(walletPdf()), await asked()], ["2 saved", null]);
  same("The card again: no purchase is added twice, and the window asks", [await importFile(cardPdf()), await asked()], ["0 saved · 2 already imported", QUESTION]);
  await button("Keep").click();
  check("Keep: the window says so", await says("Kept as spending."));
  same("and nothing has changed", await account.rows(), all(CARD_ROWS, WALLET_ROWS));
  same("Keep is not remembered: the wallet again asks again", [await importFile(walletPdf()), await asked()], ["0 saved · 2 already imported", QUESTION]);

  await account.remove(old.id);
  same("With the statement that has the purchases deleted, its payment is gone too", [await importFile(walletPdf()), await asked()], ["0 saved · 2 already imported", null]);
  const failing = (route) => (route.request().method() === "POST" ? route.fulfill({ status: 201, json: { success: true, card_bills: null } }) : route.fallback());
  await page.route("**/api/transactions", failing);
  await importFile(cardPdf(CARD.slice(2)), /^The card payments could not be saved/);
  check("A card statement with only the payment says why to save it", await says("Save this so Spendwise can spot the same payment on a wallet or bank statement. It will not count as spending."));
  await page.unroute("**/api/transactions", failing);
  await modal.getByRole("button", { name: "Save 1 card payment" }).click();
  await question.waitFor();
  same("A card statement with only the payment can be saved, also after a failure, and asks", [await modal.getByRole("status").last().innerText(), await asked()], ["1 card payment saved", QUESTION]);
}

/** Several rows, failures, and CSV, on a phone in dark mode. */
async function troubles() {
  const account = await demoAccount({ viewport: { width: 375, height: 780 }, colorScheme: "dark" });
  const { page, modal, question, importFile, asked, button, says } = await uploadOn(account, "dark");
  await account.save("credit_card", [], [["2026-11-15", 5000], ["2026-11-20", 700], ["2026-11-20", 700]]);

  const csv = (...rows) => ["Date,Description,Amount,Spent From", ...rows].join("\n");
  const two = csv("2026-11-13,Electric bill,5000,Bank account", "2026-11-14,Card bill,5000,Wallet", "2026-11-14,Market,5000,Cash");
  same("A CSV with wallet, bank and cash rows is saved", await importFile(two), "3 saved");
  same("and both bills near the payment are offered, the cash row not", await asked(), [
    SEVERAL,
    "13 Nov 2026 · Electric bill · ₱5,000.00 from your bank account", why("₱5,000.00", "15 Nov 2026"), "Remove from spending", "Keep",
    "14 Nov 2026 · Card bill · ₱5,000.00 from your wallet", why("₱5,000.00", "15 Nov 2026"), "Remove from spending", "Keep",
  ]);
  const sideways = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("div.fixed.inset-0.z-50 *")]
    .filter((el) => el.scrollWidth > el.clientWidth + 1 && (el === document.documentElement || /auto|scroll/.test(getComputedStyle(el).overflowX))).length);
  same("375px: no sideways scroll", sideways, 0);
  if (shots) await page.screenshot({ path: `${shots}/two-rows-375-dark.png` });

  let deletes = 0;
  let mode = "fail";
  await page.route("**/api/transactions", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    deletes++;
    if (mode === "fail") return route.fulfill({ status: 500, json: { error: "SECRET-DETAIL" } });
    if (mode === "offline") return route.abort("internetdisconnected");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return route.fallback();
  });
  const before = await account.rows();
  await button("Remove from spending", 1).click();
  check("A removal that fails: the window says so", await says("This could not be removed, so it still counts as spending. Please try again."));
  same("as an alert, next to both buttons", [await question.getByRole("alert").count(), await question.getByRole("button").count()], [1, 4]);
  mode = "offline";
  await button("Remove from spending", 1).click();
  check("Without a connection it says that", await says("Could not connect. Check your internet connection and try again."));
  same("The row is still there", await account.rows(), before);

  mode = "slow";
  deletes = 0;
  await button("Remove from spending", 1).focus();
  await page.keyboard.press("Enter");
  await modal.getByRole("button", { name: "Removing…" }).waitFor();
  await button("Remove from spending", 0).click({ force: true }); // while the first is on its way
  check("Pressed again, by keyboard: it is removed", await says("Removed from spending."));
  check("and the other is no longer offered for that payment", await says("Kept as spending. The card payment is already matched by what you removed."));
  same("with no buttons left, and only one row removed", [await question.getByRole("button").count(), deletes, await account.rows()],
    [0, 1, before.filter((row) => row !== "2026-11-14 5000 wallet")]);
  check("Keyboard focus goes to the answer", await page.evaluate(() => document.activeElement.textContent === "Removed from spending."));
  if (shots) await page.screenshot({ path: `${shots}/answered-375-dark.png` });
  mode = "ok";

  await importFile(csv("2026-11-18,Bill one,700,Wallet", "2026-11-19,Bill two,700,Bank account", "2026-11-20,Bill three,700,Wallet"));
  await button("Remove from spending").click();
  await question.getByText("Removed from spending.").nth(0).waitFor();
  const left = await question.getByRole("button", { name: "Remove from spending" }).count();
  await button("Remove from spending").click();
  await question.getByText("Removed from spending.").nth(1).waitFor();
  same("Two equal payments and three bills: two can be removed, the third is then no longer offered", [left, await question.getByRole("button").count()], [2, 0]);

  await page.route("**/api/transactions", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    return route.fulfill({ response, json: { ...(await response.json()), card_bills: null } });
  });
  same("A comparison that fails: the import is reported as saved, with what to do",
    await importFile(csv("2026-11-14,Card bill,5000,Wallet")), "1 saved\n\nCard bills could not be checked. Import this file again to try once more.");
  await page.unroute("**/api/transactions");
  same("Importing it again tries again", [await importFile(csv("2026-11-14,Card bill,5000,Wallet")), (await asked())?.[0]], ["0 saved · 1 already imported", ONE]);
}

// ── What counts as a match ──────────────────────────────────────────────────
const PAYMENTS = [1001, 1002, 1003, 1004, 1005, 1006].map((amount) => ["2026-11-15", amount]);
const NEAR = [["2026-11-15", 1001], ["2026-11-12", 1002], ["2026-11-11", 1003], ["2026-11-16", 1004], ["2026-11-15", 1005.01]];
const MATCHES = (source) => [`1 × 1001 on 2026-11-15: 2026-11-15 ${source}`, `1 × 1002 on 2026-11-15: 2026-11-12 ${source}`];

async function matching() {
  const [first, second] = await Promise.all([demoAccount(), demoAccount()]);
  await first.save("credit_card", [], PAYMENTS);
  const name = "only the same day and exactly 3 days before match, not 4 before, 1 after or a centavo more";
  same(`Card first, wallet: ${name}`, await first.save("wallet", NEAR), MATCHES("wallet"));
  same("and the same for a bank account", await first.save("bank", NEAR), MATCHES("bank"));
  same("A cash row and a card row do not", [await first.save("cash", [["2026-11-14", 1006]]), await first.save("credit_card", [["2026-11-14", 1006]])], [[], []]);
  same("nor does a row of another account", await second.save("wallet", [["2026-11-14", 1006], ...NEAR]), []);
  await second.save("cash", [["2026-11-14", 1003]]);
  same(`Card last: ${name}`, await second.save("credit_card", [["2026-11-14", 1004]], PAYMENTS.slice(0, 5)), MATCHES("wallet"));

  const day = "2026-10-10";
  await first.save("credit_card", [[day, 50]], [[day, 300], [day, 300]]);
  await first.save("credit_card", [[day, 50]], [[day, 300], [day, 300]]);
  same("Two equal payments on one day are both kept, and not again with a second import", await first.save("wallet", [[day, 300]]), [`2 × 300 on ${day}: ${day} wallet`]);
}

async function refusals() {
  const { post, rows } = await demoAccount();
  const good = { date: "2026-11-15", amount: 5000 };
  const row = { date: "2026-11-02", title: "Check", amount: 10 };
  const save = (card_payments, other = {}) => post({ statement_type: "credit_card", transactions: [row], card_payments, ...other });
  const cases = {
    "not a list": save("none"), "null": save(null), "over 100": save(Array(101).fill(good)),
    "an impossible date": save([good, { ...good, date: "2026-02-30" }]), "no date": save([{ amount: 5 }]),
    "an amount of zero": save([{ ...good, amount: 0 }]), "an amount as text": save([{ ...good, amount: "5000" }]), "an amount that rounds to zero": save([{ ...good, amount: 0.004 }]), "an empty payment": save([null]),
    "from a wallet": save([good], { statement_type: "wallet" }), "without a source": save([good], { statement_type: undefined }),
    "nothing at all": save([], { transactions: [] }),
  };
  for (const [name, answer] of Object.entries(cases)) {
    const [status, body] = await answer;
    check(`Card payments refused: ${name}`, status === 400 && typeof body.error === "string", `${status} ${brief(body)}`);
  }
  same("and nothing was saved", await rows(), []);
}

// ── What is stored ──────────────────────────────────────────────────────────
/** The local database, or null. Only ever used for the accounts made here. */
async function localDatabase() {
  const file = new URL("../../.env.local", import.meta.url);
  const env = { MONGODB_DB_NAME: "credit-management" };
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/) : []) {
    const m = line.match(/^\s*(MONGODB_\w+)\s*=\s*(.+)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  const local = /^http:\/\/localhost(:\d+)?$/.test(BASE) && !/prod/i.test(env.MONGODB_DB_NAME);
  if (!env.MONGODB_URI || !local) return null;
  const client = await new MongoClient(env.MONGODB_URI).connect();
  const db = client.db(env.MONGODB_DB_NAME);
  return { payments: db.collection("cardpayments"), transactions: db.collection("transactions"), close: () => client.close() };
}

/** Starts a save, but holds back most of its body. Returns what sends the rest, for the answer's status. */
function heldBack(data, cookie) {
  const body = JSON.stringify(data);
  const headers = { cookie, origin: BASE, "content-type": "application/json", "content-length": Buffer.byteLength(body) };
  const request = http.request(API, { method: "POST", headers });
  const status = new Promise((resolve) => {
    request.on("response", (response) => { response.resume(); resolve(response.statusCode); });
    request.on("error", (e) => resolve(e.message));
  });
  request.write(body.slice(0, 20));
  return () => { request.end(body.slice(20)); return status; };
}

async function stored() {
  const database = await localDatabase();
  const [account, ending] = await Promise.all([demoAccount(), demoAccount()]);
  const held = ({ id }) => database.payments.countDocuments({ user_id: id });
  /** 100 payments that no other batch has. */
  const batch = (n) => Array.from({ length: 100 }, (_, i) => ["2025-06-15", n * 1000 + i + 1]);
  try {
    await account.save("credit_card", [], batch(1));
    await Promise.all([2, 3, 4, 5, 6].map((n) => account.save("credit_card", [], batch(n))));
    const [oldest, newest] = await Promise.all([1, 6].map((n) => account.save("wallet", batch(n))));
    same("Of 600 card payments, five saves of them sent together, the 100 oldest are no longer kept", [oldest.length, newest.length], [0, 100]);

    if (!database) return console.log("SKIP  The stored card payments are counted: no local database in .env.local");
    same("and 500 are", await held(account), 500);
    same("without a description", Object.keys(await database.payments.findOne({ user_id: account.id })).sort(),
      ["__v", "_id", "amount", "createdAt", "date", "occurrence", "statement_id", "user_id"]);
    await database.payments.updateOne({ user_id: account.id, amount: 5001 }, { $set: { date: "broken" } });
    const [status, body] = await account.post({ statement_type: "wallet", transactions: [{ date: "2025-06-15", title: "Check", amount: 5001 }] });
    same("A comparison that fails on the server: the row is saved and the answer says so", [status, body.transaction?.inserted, body.card_bills], [201, 1, null]);

    await ending.save("credit_card", [["2026-11-02", 10]], [["2026-11-15", 5000]]);
    const before = await held(ending);
    const send = heldBack({ statement_type: "credit_card", transactions: [], card_payments: [{ date: "2026-11-15", amount: 60 }] }, await ending.cookie());
    await new Promise((resolve) => setTimeout(resolve, 2000));
    same("Leaving the demo deletes its payments", [before, await ending.end(), await held(ending)], [1, true, 0]);
    same("A save that was on its way is refused and leaves none", [await send(), await held(ending)], [401, 0]);
  } finally {
    await database?.close();
  }
}

try {
  const part = (name, run) => run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
  await Promise.all([
    part("Card first", cardFirst), part("Wallet first", walletFirst), part("Troubles", troubles),
    part("Matching", matching), part("Refusals", refusals), part("Stored", stored),
  ]);
  same("No page errors", pageErrors, []);
} finally {
  // One of them has already ended.
  const removed = await Promise.all(accounts.map((request) => request.post(`${BASE}/api/demo/exit`, { headers: { origin: BASE } }).then((r) => r.status(), () => 0)));
  check("The demo accounts are deleted", removed.every((status) => status === 200 || status === 401), brief(removed));
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
