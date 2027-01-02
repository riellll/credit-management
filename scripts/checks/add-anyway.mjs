// Local-only check of "Add anyway": a second real purchase with the same date,
// amount and source can be added, in the AI assistant and in "Add Manually". One
// press adds one row, whatever is sent twice, an import afterwards still adds
// nothing, and the account limit holds. Runs in throwaway demo accounts, so it
// needs no seeded session, and deletes them at the end. The AI's replies are
// answered in the browser; the rows are really saved.
//
//   node scripts/checks/add-anyway.mjs [baseUrl] [--shots <folder>]

import fs from "node:fs";
import { chromium } from "playwright";
import { walletPdf } from "./samples/maya-statements.mjs";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const LIST = `${BASE}/api/transactions`;
const MANUAL = `${LIST}/manual`;
const LIMIT = 1000;
const OFFLINE = "Could not connect. Check your internet connection and try again.";
const FULL = `Not enough room: a demo account can hold 1,000 transactions, and you have 1,000. Delete some, or sign in with Google for your own account.`;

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

/** A demo account without any rows, and what it can do through the app's own routes. */
async function emptyAccount() {
  const context = await browser.newContext({ extraHTTPHeaders: { origin: BASE } });
  const { request } = context;
  const signIn = await request.post(`${BASE}/api/auth/sign-in/anonymous`, { data: {} });
  if (!signIn.ok()) throw new Error(`no demo account: ${signIn.status()}`);
  accounts.push(request);
  const send = async (url, data) => {
    // The app closes idle connections, sometimes just as one is used again. Only that is retried.
    const response = await request.post(url, { data, timeout: 60_000, maxRetries: 2 });
    return [response.status(), await response.json().catch(() => null)];
  };
  // Neither may fail unseen: sample rows that stay would be counted as the check's own.
  const answer = async (what, response) => {
    if (!response.ok()) throw new Error(`${what}: ${response.status()} ${(await response.text()).slice(0, 200)}`);
    return response.json();
  };
  const statements = async () => (await answer("the transactions could not be loaded", await request.get(LIST, { maxRetries: 2 }))).transactions;
  const remove = async (data) => answer("a row could not be deleted", await request.delete(LIST, { data, maxRetries: 2 }));
  await Promise.all((await statements()).map((s) => remove({ type: "statement", statement_id: s.id })));
  const left = await statements();
  if (left.length) throw new Error(`the demo account still has ${left.length} statements after they were deleted`);
  /** An ordinary save by hand, or with `existing` one that adds a row anyway. */
  const save = (rows, existing) => send(MANUAL, { transactions: [rows].flat(), existing });
  return {
    context,
    send,
    save,
    statements,
    /** The results of a save: "added", or "duplicate 2" when there are two. */
    results: async (rows, existing) => said(await save(rows, existing)),
    importRows: async (rows, source) => {
      const transactions = rows.map(({ date, description: title, amount }) => ({ date, title, amount }));
      const [, body] = await send(LIST, { transactions, transaction_name: "Import", statement_type: source });
      return [body?.transaction?.inserted, body?.transaction?.duplicates];
    },
    removeRow: (id) => remove({ type: "transaction", transaction_id: id }),
    /** Every stored amount, sorted. */
    amounts: async () => (await statements()).flatMap((s) => s.data.map((t) => t.amount)).sort((a, b) => a - b),
  };
}
const said = ([status, body]) => (status === 201 ? body.results.map((r) => (r.status === "added" ? "added" : `${r.status} ${r.existing}`)).join() : status);

const row = (date, amount, description = "Coffee", type = "cash") => ({ date, description, amount, type });
const times = (n, value) => Array(n).fill(value);

// ── The server ──────────────────────────────────────────────────────────────
async function server() {
  const [account, other] = await Promise.all([emptyAccount(), emptyAccount()]);
  const coffee = row("2026-03-02", 50);
  const { results, amounts, save } = account;

  same("A first purchase is added", await results(coffee), "added");
  same("An equal one is a duplicate, and the answer says how many there are", await results({ ...coffee, description: "Afternoon coffee" }), "duplicate 1");
  same("Sent again with that number, it is added", await results(coffee, 1), "added");
  same("The same request once more adds nothing, and gives the new number", await results(coffee, 1), "duplicate 2");
  same("Two are stored", await amounts(), times(2, 50));
  same("A third and a fourth can be added", [await results(coffee, 2), await results(coffee), await results(coffee, 3)], ["added", "duplicate 3", "added"]);
  const together = await Promise.all(times(10, 0).map(() => save(coffee, 4)));
  same("The same request 10 times together adds one", together.map(said).sort(), ["added", ...times(9, "duplicate 5")]);
  same("Five are stored", await amounts(), times(5, 50));

  // Someone else's equal rows do not count, in either direction.
  same("Another account does not have it", await other.results(coffee), "added");
  same("and its number is its own", [await other.results(coffee), await other.results(coffee, 1)], ["duplicate 1", "added"]);
  same("Neither changes the first account", await results(coffee), "duplicate 5");

  // What is sent is checked.
  const before = await amounts();
  const bad = [0, -1, 1.5, "1", null, true, [1], {}, 1e300];
  same("400 for an `existing` that is not a whole number from 1 up", await Promise.all(bad.map((n) => results(coffee, n))), times(bad.length, 400));
  same("400 for more than one row with it", await results([coffee, row("2026-03-03", 10)], 5), 400);
  same("400 for a bad row with it", await results({ ...coffee, amount: -50 }, 5), 400);
  const signedOut = await fetch(MANUAL, { method: "POST", headers: { "Content-Type": "application/json", origin: BASE }, body: JSON.stringify({ transactions: [coffee], existing: 5 }) });
  same("401 when signed out", signedOut.status, 401);
  same("None of these stored anything", await amounts(), before);
}

/** A row that was deleted leaves a gap in the numbers. */
async function gap() {
  const account = await emptyAccount();
  const { results, save } = account;
  const tea = row("2026-03-04", 30, "Tea");
  const ids = [];
  for (const existing of [undefined, 1, 2]) {
    const [, { groups }] = await save(tea, existing);
    ids.push((await account.statements()).find((s) => s.id === groups[0].id).data[0]._id);
  }
  await account.removeRow(ids[1]);
  same("After the second of three is deleted, it is a duplicate of two", await results(tea), "duplicate 2");
  const race = await Promise.all(times(10, 0).map(() => save(tea, 2)));
  same("10 requests together fill the gap once", race.map(said).sort(), ["added", ...times(9, "duplicate 3")]);
  same("and an import of all three adds nothing", await account.importRows(times(3, tea), "cash"), [0, 3]);
  same("A fourth one in an import is still new", await account.importRows(times(4, tea), "cash"), [1, 3]);
}

// ── A full account ──────────────────────────────────────────────────────────
async function fullAccount() {
  const account = await emptyAccount();
  const coffee = row("2026-04-01", 50);
  const filler = Array.from({ length: LIMIT - 1 }, (_, i) => row("2026-01-05", i + 1000));
  same("Full account: the rows are there", [await account.results(coffee), await account.importRows(filler, "cash")], ["added", [LIMIT - 1, 0]]);

  const app = await open(account, [coffee]);
  const { page, panel } = app;
  await propose(app, 1);
  await button(card(panel, 0), "Confirm").click();
  await button(card(panel, 0), "Add anyway").click();
  await card(panel, 0).getByRole("alert").waitFor();
  same("Full account: the assistant says there is no room", await card(panel, 0).getByRole("alert").innerText(), FULL);
  check("and the card keeps its button", await button(card(panel, 0), "Add anyway").isEnabled());

  const modal = await openManual(app);
  await fill(modal, 0, coffee);
  await saveForm(modal);
  await button(modal, "Add anyway").click();
  await modal.getByRole("alert").waitFor();
  same("Full account: Add Manually says so too", await modal.getByRole("alert").innerText(), FULL);
  check("and the row keeps its button", await button(modal, "Add anyway").isEnabled());
  same("Full account: nothing is stored", (await account.amounts()).length, LIMIT);
  await page.context().close();
}

// ── In the browser ──────────────────────────────────────────────────────────
/** The dashboard, with the assistant open. It proposes `proposals`, one reply each. */
async function open(account, proposals, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: await account.context.storageState(), ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.addInitScript((t) => localStorage.setItem("theme", t), options.colorScheme ?? "light");
  const replies = [...proposals];
  await page.route("**/api/chat", (route) => route.request().method() === "GET"
    ? route.fulfill({ json: { provider: "claude" } })
    : route.fulfill({ contentType: "application/x-ndjson", body: [replies.shift()].flat().map((proposal) => `${JSON.stringify({ type: "proposal", proposal })}\n`).join("") }));
  const sent = [];
  page.on("request", (r) => { if (r.url() === MANUAL) sent.push(r.postDataJSON().existing ?? null); });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.getByText("Total Spend", { exact: true }).waitFor();
  // By keyboard: the development build floats a badge of its own over this button.
  await page.getByRole("button", { name: "Open AI assistant" }).press("Enter");
  const panel = page.locator("aside").filter({ has: page.getByRole("button", { name: "Close assistant" }) });
  return { page, panel, sent, phone: !!options.viewport };
}
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const descriptions = (panel) => panel.getByPlaceholder("Description", { exact: true });
const card = (panel, n) => descriptions(panel).nth(n).locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
/** Asks the assistant for its next reply, and waits until there are `cards` cards. */
async function propose({ page, panel }, cards) {
  await panel.getByPlaceholder(/^Ask about your transactions/).fill("Please add this");
  await page.keyboard.press("Enter");
  await descriptions(panel).nth(cards - 1).waitFor();
}
/** The card's own message, once nothing on it is being saved. */
async function notice(panel, n) {
  await card(panel, n).getByText(/^(Saving|Adding)…$/).waitFor({ state: "detached" });
  return (await card(panel, n).getByRole("status").innerText()).replace(/\s+/g, " ").trim();
}
const ADDED = /^added to your transactions$/i;
const notAdded = (n) => `Not added You already have ${n === 1 ? "a ₱50.00 cash transaction" : `${n} cash transactions of ₱50.00`} on this date.`;

async function openManual({ page, panel, phone }) {
  await button(panel, "Close assistant").press("Enter");
  if (phone) await button(page, "Open menu").click();
  await page.getByRole("button", { name: "Add Manually" }).click();
  return page.locator("div.fixed").filter({ hasText: "Add Transactions Manually" }).last();
}
async function fill(modal, n, { date, description, amount, type }) {
  await modal.locator('input[type="date"]').nth(n).fill(date);
  await modal.getByPlaceholder("e.g. Groceries").nth(n).fill(description);
  await modal.getByPlaceholder("0.00").nth(n).fill(String(amount));
  await modal.locator("select").nth(n).selectOption(type);
}
/** Waits for a result, and returns what the form says: its message, and the amount of each row. */
async function form(modal) {
  await modal.getByText(/^(Saving|Adding)…$/).waitFor({ state: "detached" });
  return [(await modal.getByRole("status").innerText()).trim(), ...(await modal.getByPlaceholder("0.00").evaluateAll((els) => els.map((el) => el.value)))];
}
async function saveForm(modal) {
  await modal.getByRole("button", { name: /^Save \d/ }).click();
  return form(modal);
}
/** How the focused element describes itself. */
const focus = (page) => page.evaluate(() => document.activeElement?.getAttribute("role") ?? document.activeElement?.textContent ?? "");
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
/** Answers the next saves with this, until the returned function is called. */
async function breakSaves(page, how) {
  await page.route(MANUAL, how);
  return () => page.unroute(MANUAL, how);
}
const failWith500 = (route) => route.fulfill({ status: 500, json: { error: "Failed to save transaction" } });
const offline = (route) => route.abort("internetdisconnected");
/** The row is saved, but the answer never arrives. */
const loseAnswer = async (route) => { await route.fetch(); await route.abort("connectionreset"); };

async function assistant() {
  const account = await emptyAccount();
  const coffee = row("2026-05-04", 50);
  await account.save(coffee);
  const app = await open(account, [coffee, [coffee, coffee], coffee, coffee]);
  const { page, panel, sent } = app;
  const total = (text) => page.locator("main").getByText(text, { exact: true }).first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  check("Assistant: the page shows ₱50", await total("₱50"));

  await propose(app, 1);
  await button(card(panel, 0), "Confirm").click();
  same("Assistant: a duplicate says so", await notice(panel, 0), notAdded(1));
  check("and has Add anyway next to Dismiss", (await button(card(panel, 0), "Add anyway").isVisible()) && (await button(card(panel, 0), "Dismiss").isVisible()));
  await shot(page, "assistant-not-added");
  await button(card(panel, 0), "Add anyway").dblclick();
  check("Assistant: after Add anyway the card says it was added", ADDED.test(await notice(panel, 0)), await notice(panel, 0));
  same("Assistant: a double click sends one request", sent, [null, 1]);
  same("and stores one row", await account.amounts(), times(2, 50));
  check("and the page behind it shows ₱100", await total("₱100"));

  // Two equal cards: adding one tells the other the new number.
  await propose(app, 3);
  for (const n of [1, 2]) await button(card(panel, n), "Confirm").click();
  same("Assistant: a card says how many there are", [await notice(panel, 1), await notice(panel, 2)], times(2, notAdded(2)));
  await button(card(panel, 1), "Add anyway").press("Enter");
  check("Assistant, by keyboard: it is added", ADDED.test(await notice(panel, 1)), await notice(panel, 1));
  await page.waitForTimeout(100);
  same("and the focus goes to the result", await focus(page), "status");
  await shot(page, "assistant-focus");
  same("and the equal card says the new number", await notice(panel, 2), notAdded(3));

  for (const [name, how, message] of [["a server error", failWith500, "Failed to save transaction"], ["no connection", offline, OFFLINE]]) {
    const repair = await breakSaves(page, how);
    await button(card(panel, 2), "Add anyway").press("Enter");
    await card(panel, 2).getByText(message, { exact: true }).waitFor();
    same(`Assistant, ${name}: the card keeps its button, with the focus on it`, [await notice(panel, 2), await focus(page)], [notAdded(3), "Add anyway"]);
    await repair();
  }
  const repair = await breakSaves(page, loseAnswer);
  await button(card(panel, 2), "Add anyway").click();
  await card(panel, 2).getByText(OFFLINE, { exact: true }).waitFor();
  await repair();
  await button(card(panel, 2), "Add anyway").click();
  await card(panel, 2).getByText(/already have 4/).waitFor();
  check("Assistant: after a lost answer, pressing again says it is there", (await notice(panel, 2)) === notAdded(4) && (await card(panel, 2).getByRole("alert").count()) === 0);
  same("and adds nothing twice", await account.amounts(), times(4, 50));

  await card(panel, 2).locator('input[type="number"]').fill("51");
  same("Assistant: an edit takes Add anyway away", [await button(card(panel, 2), "Add anyway").count(), await button(card(panel, 2), "Confirm").count()], [0, 1]);
  await button(card(panel, 2), "Confirm").click();
  check("and it saves as usual", ADDED.test(await notice(panel, 2)) && sent.at(-1) === null);
  await page.context().close();
}

async function manually() {
  const account = await emptyAccount();
  const [coffee, bus, lunch] = [row("2026-06-01", 50), row("2026-06-02", 13, "Bus", "wallet"), row("2026-06-01", 120, "Lunch")];
  await account.save([coffee, bus]);
  const app = await open(account, []);
  const { page, sent } = app;
  const modal = await openManual(app);
  const why = (date) => modal.locator("fieldset p").nth(date);
  for (const [n, r] of [coffee, lunch, bus].entries()) {
    if (n) await modal.getByRole("button", { name: "Add another transaction" }).click();
    await fill(modal, n, r);
  }
  same("Form: one of three is added", await saveForm(modal), ["1 transaction added. 2 were skipped: you already have transactions with the same date, amount and type.", "50", "13"]);
  same("Form: each skipped row says why", [await why(0).innerText(), await why(1).innerText()], ["Not added. You already have a ₱50.00 cash transaction on this date.", "Not added. You already have a ₱13.00 wallet transaction on this date."]);
  same("and has its own button", await button(modal, "Add anyway").count(), 2);
  await shot(page, "form-two-skipped");

  // The second click lands where the next row's button moves to.
  const { x, y, width, height } = await button(modal, "Add anyway").first().boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.waitForTimeout(250);
  await page.mouse.click(x + width / 2, y + height / 2);
  same("Form: only that row is added and leaves, also after a double click", await form(modal), ["1 transaction added.", "13"]);
  same("and one request was sent", sent, [null, 1]);
  same("Form: the rows are stored", await account.amounts(), [13, 50, 50, 120]);
  check("Form: the other row keeps its button", await button(modal, "Add anyway").isEnabled());

  for (const [name, how, message] of [["a server error", failWith500, "Failed to save transaction"], ["no connection", offline, OFFLINE]]) {
    const repair = await breakSaves(page, how);
    await button(modal, "Add anyway").press("Enter");
    await modal.getByText(message, { exact: true }).waitFor();
    same(`Form, ${name}: the row keeps its button, with the focus on it`, [await button(modal, "Add anyway").isEnabled(), await focus(page)], [true, "Add anyway"]);
    await repair();
  }
  const repair = await breakSaves(page, loseAnswer);
  await button(modal, "Add anyway").click();
  await modal.getByText(OFFLINE, { exact: true }).waitFor();
  await repair();
  await button(modal, "Add anyway").click();
  same("Form: after a lost answer, pressing again says it is there", await form(modal), ["Nothing was added: you already have 2 transactions with the same date, amount and type.", "13"]);
  same("and adds nothing twice", await account.amounts(), [13, 13, 50, 50, 120]);

  await modal.getByPlaceholder("0.00").fill("14");
  same("Form: an edit takes Add anyway away", await button(modal, "Add anyway").count(), 0);
  same("and the row saves as usual", [await saveForm(modal), sent.at(-1)], [["1 transaction added.", ""], null]);

  // Two equal rows: each press adds one, and the last leaves an empty form.
  await fill(modal, 0, coffee);
  await modal.getByRole("button", { name: "Add another transaction" }).click();
  await fill(modal, 1, { ...coffee, description: "Cofee" });
  await saveForm(modal);
  same("Form: a third equal row in one save with a fourth", await account.amounts(), [13, 13, 14, 50, 50, 120]);
  await button(modal, "Add anyway").first().press("Enter");
  await form(modal);
  same("Form, by keyboard: the focus goes to the result", await focus(page), "status");
  await shot(page, "form-focus");
  same("Form: the equal row says the new number", await why(0).innerText(), "Not added. You already have 3 cash transactions of ₱50.00 on this date.");
  await button(modal, "Add anyway").press("Enter");
  await button(modal, "Add anyway").waitFor({ state: "detached" });
  same("Form: and is added with one press", [await form(modal), await account.amounts()], [["1 transaction added.", ""], [13, 13, 14, 50, 50, 50, 50, 120]]);
  await page.context().close();
}

/** Rows that are not saved yet, next to a skipped one that is added anyway. */
async function besideUnsaved() {
  const account = await emptyAccount();
  const [coffee, bus, snack] = [row("2026-06-08", 50), row("2026-06-08", 13, "Bus"), row("2026-06-08", 75, "Snack")];
  await account.save([coffee, bus]);
  const app = await open(account, []);
  const { page } = app;
  const modal = await openManual(app);
  const another = modal.getByRole("button", { name: "Add another transaction" });
  /** The buttons at the bottom of the form. */
  const footer = async () => (await modal.getByRole("button", { name: /^(Save \d.*|Cancel|Close)$/ }).allInnerTexts()).join();
  const addAnyway = async () => {
    await button(modal, "Add anyway").click();
    return form(modal);
  };

  await fill(modal, 0, coffee);
  await another.click();
  await fill(modal, 1, bus);
  await saveForm(modal);
  const names = ["Date", "Description", "Amount", "Type"].map((field) => modal.getByLabel(`${field}, row 2`, { exact: true }).count());
  same("The form's X and the fields of each row have names", [await button(modal, "Close window").count(), ...(await Promise.all(names))], times(5, 1));
  same("Beside a skipped row: no Save while every row is skipped", await footer(), "Close");
  await modal.getByPlaceholder("0.00").nth(1).fill("14");
  same("Beside a skipped row: correcting another one brings Save", await footer(), "Cancel,Save 2 transactions");
  same("Beside a corrected row: the skipped one is added", await addAnyway(), ["1 transaction added.", "14"]);
  same("and the corrected one can still be saved", await footer(), "Cancel,Save 1 transaction");
  await shot(page, "form-corrected-row-left");
  same("and is", [await saveForm(modal), await account.amounts()], [["1 transaction added.", ""], [13, 14, 50, 50]]);
  same("Then only Close is left", await footer(), "Close");

  await fill(modal, 0, coffee);
  await saveForm(modal);
  await another.click();
  await fill(modal, 1, snack);
  same("Beside a new row: the skipped one is added", await addAnyway(), ["1 transaction added.", "75"]);
  same("and the new one can still be saved", await footer(), "Cancel,Save 1 transaction");
  same("and is", [await saveForm(modal), await account.amounts()], [["1 transaction added.", ""], [13, 14, 50, 50, 50, 75]]);

  await fill(modal, 0, coffee);
  await saveForm(modal);
  const repair = await breakSaves(page, failWith500);
  await button(modal, "Add anyway").click();
  await modal.getByRole("alert").waitFor();
  same("After a failed Add anyway there is no Save for a skipped row", await footer(), "Close");
  await shot(page, "form-failed");
  await repair();
  await page.context().close();
}

// ── Importing afterwards ────────────────────────────────────────────────────
async function importing() {
  const account = await emptyAccount();
  const load = row("2026-07-06", 100, "Load", "wallet");
  const sago = row("2026-07-07", 35, "Sago");
  const results = [];
  for (const existing of [undefined, 1]) results.push(await account.results(load, existing), await account.results(sago, existing));
  same("Import: two rows were added with Add anyway", results, times(4, "added"));
  // A third one, and the second deleted and added again.
  const second = (await account.statements()).filter((s) => s.data[0].title === "Sago")[0].data[0]._id; // the newest is first
  const again = [await account.results(sago, 2)];
  await account.removeRow(second);
  again.push(await account.results(sago), await account.results(sago, 2));
  same("Import: the second of three was deleted, and added again", again, ["added", "duplicate 2", "added"]);

  const { page } = await open(account, []);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /^export data$/i }).click()]);
  const csv = fs.readFileSync(await download.path());
  same("Import: the export has all five", csv.toString("utf8").trim().split(/\r?\n/).length - 1, 5);

  await page.getByRole("button", { name: /upload pdf \/ csv/i }).click();
  const modal = page.locator("div.fixed.inset-0.z-50");
  const file = modal.locator('input[type="file"]');
  const save = async (read) => {
    await button(modal, read).click();
    await modal.getByRole("button", { name: /^Save \d+ transaction/ }).click();
    const note = modal.getByText(/^\d+ saved/);
    await note.waitFor();
    return note.innerText();
  };
  await file.setInputFiles({ name: "export.csv", mimeType: "text/csv", buffer: csv });
  same("Import: the export adds nothing", await save("Read CSV"), "0 saved · 5 already imported");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /upload pdf \/ csv/i }).click();
  const detail = "Pay with PayMaya Wallet QR On Us";
  const statement = walletPdf(times(2, [load.date, "Purchased", detail, -10000]));
  await file.setInputFiles({ name: "wallet.pdf", mimeType: "application/pdf", buffer: statement });
  same("Import: nor does a statement with the same two purchases", await save("Parse PDF"), "0 saved · 2 already imported");
  same("Import: five are stored", await account.amounts(), [35, 35, 35, 100, 100]);
  await page.context().close();
}

// ── On a phone ──────────────────────────────────────────────────────────────
async function phone(colorScheme) {
  const account = await emptyAccount();
  const rent = row("2026-08-01", 123456.78, "Rent", "wallet");
  await account.save(rent);
  const app = await open(account, [rent], { viewport: { width: 375, height: 812 }, colorScheme });
  const { page, panel } = app;
  /** Whether all of it is on the screen, with nothing over its middle. */
  const fits = (locator) => locator.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return left >= 0 && right <= innerWidth && el.scrollWidth <= el.clientWidth + 1 && el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
  });
  await propose(app, 1);
  await button(card(panel, 0), "Confirm").click();
  await notice(panel, 0);
  await page.waitForTimeout(900); // the chat scrolls to it
  check(`375px, ${colorScheme}: the card's button fits`, await fits(button(card(panel, 0), "Add anyway")));
  await shot(page, `card-${colorScheme}`);

  const modal = await openManual(app);
  const scroller = modal.locator(".overflow-y-auto");
  const sideways = () => scroller.evaluate((el) => el.scrollWidth);
  await fill(modal, 0, rent);
  // Filling can scroll the form sideways, which it could before.
  const before = await sideways();
  await saveForm(modal);
  await scroller.evaluate((el) => el.scrollTo(0, 0));
  check(`375px, ${colorScheme}: the row's button and reason fit`, (await fits(button(modal, "Add anyway"))) && (await fits(modal.locator("fieldset p"))));
  same(`375px, ${colorScheme}: no more sideways scroll than without them`, await sideways(), before);
  await shot(page, `form-${colorScheme}`);
  await button(modal, "Add anyway").click();
  same(`375px, ${colorScheme}: it is added`, await form(modal), ["1 transaction added.", ""]);
  await page.context().close();
}

const parts = {
  "the server": server,
  "a gap": gap,
  "a full account": fullAccount,
  "the assistant": assistant,
  "Add Manually": manually,
  "beside unsaved rows": besideUnsaved,
  importing,
  "phone, light": () => phone("light"),
  "phone, dark": () => phone("dark"),
};
try {
  await Promise.all(Object.entries(parts).map(([name, run]) =>
    run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]))));
  same("No page errors", pageErrors, []);
} finally {
  const ended = await Promise.all(accounts.map((request) => request.post(`${BASE}/api/demo/exit`).then((r) => r.ok(), () => false)));
  check("The demo accounts are deleted", ended.length > 0 && ended.every(Boolean));
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
