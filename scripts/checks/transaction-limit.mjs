// Local-only check that an account stops at its limit of transactions: a save
// that does not fit is refused whole, rows it already has take no room, deleting
// makes room, saves sent together cannot pass the limit, and the message shows in
// every window that adds transactions, as does the one for a lost connection. And a save that is running when its demo
// account ends is refused, and leaves no rows behind, and only the app's own way of
// ending a demo account works. Runs in throwaway demo accounts, so it needs no
// seeded session, and deletes them at the end.
//
// Rows without an account cannot be seen through the app, so that one line counts
// them in the local database, which it finds in .env.local. It is skipped without.
//
//   node scripts/checks/transaction-limit.mjs [baseUrl] [--shots <folder>]

import fs from "node:fs";
import http from "node:http";
import { MongoClient } from "mongodb";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const URL_API = `${BASE}/api/transactions`;
const LIMIT = 1000;

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => (JSON.stringify(value) ?? "undefined").slice(0, 300);
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)}, expected ${brief(want)}`);

const number = (n) => n.toLocaleString("en-US");
const full = (held) =>
  `Not enough room: a demo account can hold ${number(LIMIT)} transactions, and you have ${number(held)}. ` +
  `Delete some, ${held < LIMIT ? "add fewer, " : ""}or sign in with Google for your own account.`;
const OFFLINE = "Could not connect. Check your internet connection and try again.";
const refused = (held) => [409, { error: full(held) }];

const browser = await chromium.launch();
const accounts = [];
const pageErrors = [];

/** A demo account, and what it can do through the app's own routes. */
async function demoAccount(keep = true) {
  const context = await browser.newContext({ extraHTTPHeaders: { origin: BASE } });
  const { request } = context;
  const signIn = await request.post(`${BASE}/api/auth/sign-in/anonymous`, { data: {} });
  if (!signIn.ok()) throw new Error(`no demo account: ${signIn.status()}`);
  if (keep) accounts.push(request);
  const send = async (url, data) => {
    // The app closes idle connections, sometimes just as one is used again. Only that is retried.
    const response = await request.post(url, { data, timeout: 60_000, maxRetries: 2 });
    // A closed address of the sign-in library answers with plain text.
    return [response.status(), await response.json().catch(() => response.text())];
  };
  const statements = async () => (await (await request.get(URL_API)).json()).transactions ?? [];
  /** Every stored row, in an order that does not depend on the answer's. */
  const stored = async () => (await statements()).flatMap((s) => s.data).map((t) => [t._id, t.date, t.amount, t.title].join("|")).sort();
  return {
    id: (await signIn.json()).user.id,
    end: async () => (await request.post(`${BASE}/api/demo/exit`, { timeout: 60_000 })).ok(),
    cookie: async () => (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; "),
    state: () => context.storageState(),
    save: (transactions) => send(URL_API, { transactions, transaction_name: "Check", statement_type: "cash" }),
    manual: (transactions) => send(`${URL_API}/manual`, { transactions }),
    send,
    statements,
    stored,
    remove: (id) => request.delete(URL_API, { data: { type: "statement", statement_id: id } }),
  };
}

let next = 0;
/** `n` rows that no other call returns, as each one has an amount of its own. */
const newRows = (n) => Array.from({ length: n }, () => ({ date: "2024-02-01", title: "Taho", amount: ++next }));
/** The same for the manual route, on two dates, which it saves as two statements. */
const newManual = (n) => newRows(n).map(({ amount }, i) => ({ date: `2024-03-0${1 + (i % 2)}`, description: "Taho", amount, type: "cash" }));
const counts = ([status, body]) => [status, body?.transaction?.inserted, body?.transaction?.duplicates];

// ── One save at a time ──────────────────────────────────────────────────────
async function oneAtATime() {
  const account = await demoAccount();
  const start = (await account.stored()).length;
  const first = newRows(LIMIT - 10 - start);
  same("A save that fits is accepted", counts(await account.save(first)), [201, first.length, 0]);

  const before = await account.stored();
  const [imported, byHand] = await Promise.all([account.save(newRows(20)), account.manual(newManual(20))]);
  same("At 990, 20 more are refused", imported, refused(990));
  same("and by hand", byHand, refused(990));
  same("and none of them is kept", await account.stored(), before);
  const last = newRows(10);
  same("10 more are saved, up to exactly the limit", counts(await account.save(last)), [201, 10, 0]);

  const atLimit = await account.stored();
  same("The account holds 1,000", atLimit.length, LIMIT);
  // Together, to save time: none of these should change anything.
  const own = first.slice(0, 500);
  const [one, oneByHand, again, againAndOne, [status, body]] = await Promise.all([
    account.save(newRows(1)),
    account.manual(newManual(1)),
    account.save(own),
    account.save([...own, ...newRows(1)]),
    account.manual([{ ...own[0], description: "Taho", type: "cash" }]),
  ]);
  same("At the limit, one more is refused", one, refused(LIMIT));
  same("and by hand", oneByHand, refused(LIMIT));
  same("500 rows it already has are accepted as duplicates", counts(again), [201, 0, 500]);
  same("The same 500 and a new one are refused", againAndOne, refused(LIMIT));
  same("By hand, a row it already has is a duplicate too", [status, body.results], [201, [{ status: "duplicate", existing: 1 }]]);
  same("The stored rows are unchanged by all of these", await account.stored(), atLimit);

  const statement = (await account.statements()).find((s) => s.data.length === first.length);
  await account.remove(statement.id);
  same("After deleting a statement, as many new rows fit", counts(await account.save(newRows(first.length))), [201, first.length, 0]);
  same("and one more does not", await account.save(newRows(1)), refused(LIMIT));
}

// ── Saves sent together ─────────────────────────────────────────────────────
/** An empty account, and a way to send it several saves at once. */
async function emptyAccount() {
  const account = await demoAccount();
  const amounts = async () => (await account.stored()).map((row) => Number(row.split("|")[2])).sort((a, b) => a - b);
  const empty = async () => { await Promise.all((await account.statements()).map((s) => account.remove(s.id))); };

  await empty();

  /** Sends all of these at once. The rows kept must be those of the saves that were accepted. */
  async function round(name, send, saves, already = []) {
    const answers = await Promise.all(saves.map(send));
    const accepted = saves.filter((_, i) => answers[i][0] === 201);
    const kept = await amounts();
    const others = answers.map(([status]) => status).filter((status) => status !== 201 && status !== 409);
    same(`${name}: each is accepted or refused`, others, []);
    check(`${name}: the account stays within the limit`, kept.length <= LIMIT, `${kept.length} rows, ${accepted.length} accepted`);
    same(`${name}: exactly the rows of the accepted saves are kept`, kept, [...already, ...accepted.flat()].map((t) => t.amount).sort((a, b) => a - b));
  }
  return { account, empty, round };
}
const eight = (make) => Array.from({ length: 8 }, make);

async function importsTogether() {
  const { account, empty, round } = await emptyAccount();
  for (let n = 1; n <= 3; n++) {
    await round(`8 imports of 400 together, round ${n}`, account.save, eight(() => newRows(400)));
    await empty();
  }
}

async function manualTogether() {
  const { account, round } = await emptyAccount();
  const already = newRows(750);
  await account.save(already);
  for (let n = 1; n <= 3; n++) {
    await round(`8 manual saves of 100 together, round ${n}`, account.manual, eight(() => newManual(100)), already);
    const manual = (await account.statements()).filter((s) => s.transaction_name.startsWith("Manual"));
    await Promise.all(manual.map((s) => account.remove(s.id)));
  }
}

// ── The account ends during a save ──────────────────────────────────────────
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
  return { transactions: client.db(env.MONGODB_DB_NAME).collection("transactions"), close: () => client.close() };
}

/** Starts a save, but holds back most of its body. Returns what sends the rest, for the answer's status. */
function heldBack(url, data, cookie) {
  const body = JSON.stringify(data);
  const headers = { cookie, origin: BASE, "content-type": "application/json", "content-length": Buffer.byteLength(body) };
  const request = http.request(url, { method: "POST", headers });
  const status = new Promise((resolve) => {
    request.on("response", (response) => { response.resume(); resolve(response.statusCode); });
    request.on("error", (e) => resolve(e.message));
  });
  request.write(body.slice(0, 20));
  return () => { request.end(body.slice(20)); return status; };
}

async function endedDuringSave() {
  const ids = [];
  const account = async () => {
    const made = await demoAccount(false);
    ids.push(made.id);
    return made;
  };
  const ended = [];

  /**
   * Saves on their way when the account ends `delay` ms later. One that checked the
   * account just before it was deleted may be accepted, even if its answer arrives
   * after. What must hold is that no rows stay, which is counted at the end.
   */
  async function ordinary(delay) {
    const { save, manual, end } = await account();
    let over = false;
    const late = [];
    const saves = [save(newRows(300)), save(newRows(300)), manual(newManual(100))]
      .map((answer) => answer.then(([status]) => over && late.push(status)));
    await new Promise((resolve) => setTimeout(resolve, delay));
    ended.push(await end());
    over = true;
    await Promise.all(saves);
    same(`The account ends ${delay} ms into three saves: an answer after that is saved or refused, never an error`, late.filter((status) => status !== 401 && status !== 201), []);
  }
  /** Saves whose session was checked before the account ended, and whose body came after. */
  async function bodyAfter() {
    const { cookie, end } = await account();
    const signedIn = await cookie();
    const sends = [
      heldBack(URL_API, { transactions: newRows(300), transaction_name: "Check", statement_type: "cash" }, signedIn),
      heldBack(`${URL_API}/manual`, { transactions: newManual(100) }, signedIn),
    ];
    await new Promise((resolve) => setTimeout(resolve, 3000));
    ended.push(await end());
    same("The account ends before a save's body arrives: the import and the manual save are refused", await Promise.all(sends.map((send) => send())), [401, 401]);
  }
  /** The sign-in library can delete a demo account too, but would leave its rows behind. */
  async function libraryDelete() {
    const { send, save, stored, end } = await account();
    await save(newRows(5));
    const before = await stored();
    const [status] = await send(`${BASE}/api/auth/delete-anonymous-user`, {});
    same("The sign-in library does not delete a demo account", status, 404);
    same("and the account still has its rows", [before.length > 5, await stored()], [true, before]);
    same("and can still save", counts(await save(newRows(1))), [201, 1, 0]);
    ended.push(await end());
  }

  const database = await localDatabase();
  try {
    await Promise.all([...[100, 500, 900].map(ordinary), bodyAfter(), libraryDelete()]);
    same("The accounts that ended are deleted", ended, [true, true, true, true, true]);
    if (database) same("and none of their rows is left", await database.transactions.countDocuments({ user_id: { $in: ids } }), 0);
    else console.log("SKIP  and none of their rows is left: no local database in .env.local");
  } finally {
    await database?.transactions.deleteMany({ user_id: { $in: ids } });
    await database?.close();
  }
}

// ── What the user sees ──────────────────────────────────────────────────────
/** Whether all of the message is on the screen, with nothing over it or cutting it off. */
async function shows(name, message) {
  const seen = await message.waitFor({ timeout: 15_000 }).then(() => true, () => false);
  if (!seen) return check(name, false, "the message did not appear");
  await message.page().waitForTimeout(900); // the chat may still be scrolling to it
  const problem = await message.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight) return `outside the screen: ${[left, top, right, bottom]}`;
    if (el.scrollWidth > el.clientWidth) return "cut off";
    const points = [[left + 2, top + 3], [left + 2, bottom - 3], [(left + right) / 2, (top + bottom) / 2]];
    return points.every(([x, y]) => el.contains(document.elementFromPoint(x, y))) ? null : "covered";
  });
  check(name, !problem, problem);
}

async function windows() {
  const account = await demoAccount();
  await account.save(newRows(LIMIT - (await account.stored()).length));
  const before = await account.stored();
  const state = await account.state();

  async function look(width, theme) {
    const at = `${width}px, ${theme}`;
    const context = await browser.newContext({ viewport: { width, height: width < 1000 ? 812 : 900 }, storageState: state, colorScheme: theme });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000); // generous, as the other checks may be running too
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
    const proposals = [["2024-05-01", "Coffee", 50], ["2024-05-02", "Lunch", 120]].map(([date, description, amount]) => ({ date, description, amount, type: "cash" }));
    await page.route("**/api/chat", (route) => route.request().method() === "GET"
      ? route.fulfill({ json: { provider: "claude" } })
      : route.fulfill({ contentType: "application/x-ndjson", body: proposals.map((proposal) => `${JSON.stringify({ type: "proposal", proposal })}\n`).join("") }));
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.getByText("Most Recent Transactions").waitFor();
    const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}-${width}-${theme}.png` });
    const values = (inputs) => inputs.evaluateAll((els) => els.map((el) => el.value));
    const tool = async (name) => {
      if (width < 1024) await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("button", { name }).first().click();
    };
    const message = (scope) => scope.getByText(full(LIMIT), { exact: true });
    const cut = (route) => (route.request().method() === "POST" ? route.abort("internetdisconnected") : route.continue());
    /** Presses the button without a connection. The caller then presses it again with one. */
    const offline = async (name, scope, button) => {
      await page.route("**/api/transactions**", cut);
      await button.click();
      await shows(`${name}, ${at}: a lost connection is explained`, scope.getByText(OFFLINE, { exact: true }));
      await page.unroute("**/api/transactions**", cut);
    };

    await tool(/upload pdf \/ csv/i);
    const upload = page.locator("div.fixed.inset-0.z-50");
    const csv = "Date,Description,Amount\n2024-04-01,Taho,25\n2024-04-02,Jeepney fare,13\n";
    await upload.locator('input[type="file"]').setInputFiles({ name: "april.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await upload.getByRole("button", { name: "Read CSV" }).click();
    await upload.getByLabel("Description for transaction 1").fill("Taho with sago");
    const save = upload.getByRole("button", { name: /^Save \d+ transaction/ });
    await offline("Upload window", upload, save);
    await save.click();
    await shows(`Upload window, ${at}: the message shows`, message(upload));
    same(`Upload window, ${at}: the rows stay, with what was typed`, await values(upload.getByLabel(/^Description for transaction/)), ["Taho with sago", "Jeepney fare"]);
    check(`Upload window, ${at}: they can be saved again`, await save.isEnabled());
    await shot("upload");
    await upload.getByRole("button", { name: "Cancel", exact: true }).click();

    await tool("Add Manually");
    const manual = page.locator("div.fixed").filter({ hasText: "Add Transactions Manually" }).last();
    await manual.getByPlaceholder("e.g. Groceries").fill("Taho");
    await manual.getByPlaceholder("0.00").fill("25");
    const add = manual.getByRole("button", { name: /^Save \d/ });
    await offline("Add Manually", manual, add);
    await add.click();
    await shows(`Add Manually, ${at}: the message shows`, message(manual));
    same(`Add Manually, ${at}: and is announced to screen readers`, await manual.getByRole("alert").allInnerTexts(), [full(LIMIT)]);
    same(`Add Manually, ${at}: the row stays`, [await values(manual.getByPlaceholder("e.g. Groceries")), await values(manual.getByPlaceholder("0.00"))], [["Taho"], ["25"]]);
    check(`Add Manually, ${at}: it can be saved again`, await add.isEnabled());
    await shot("manual");
    await manual.getByRole("button", { name: "Cancel", exact: true }).click();

    // By keyboard: the development build floats a badge of its own over this button.
    await page.getByRole("button", { name: "Open AI assistant" }).press("Enter");
    const panel = page.locator("aside").filter({ has: page.getByRole("button", { name: "Close assistant" }) });
    await panel.getByPlaceholder(/^Ask about your transactions/).fill("Please add these");
    await page.keyboard.press("Enter");
    const cards = panel.getByPlaceholder("Description", { exact: true });
    await cards.nth(1).waitFor();
    await page.waitForTimeout(900); // the chat scrolls to the cards
    const confirm = panel.getByRole("button", { name: "Confirm", exact: true }).last();
    await offline("Assistant's card", panel, confirm);
    await confirm.click();
    await shows(`Assistant's card, ${at}: the message shows`, message(panel));
    same(`Assistant's card, ${at}: the cards stay`, await values(cards), ["Coffee", "Lunch"]);
    check(`Assistant's card, ${at}: it can be confirmed again`, await confirm.isEnabled());
    await shot("assistant");
    await context.close();
  }
  const looks = [[1280, "light"], [1280, "dark"], [375, "light"], [375, "dark"]];
  await Promise.all(looks.map(([width, theme]) => look(width, theme).catch((e) =>
    check(`Windows at ${width}px, ${theme}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]))));
  same("Windows: nothing was stored", await account.stored(), before);
}

try {
  const part = (name, run) => run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
  await Promise.all([part("One at a time", oneAtATime), part("Imports together", importsTogether), part("Manual saves together", manualTogether), part("Account ended", endedDuringSave), part("Windows", windows)]);
  same("No page errors", pageErrors, []);
} finally {
  const removed = await Promise.all(accounts.map((request) => request.post(`${BASE}/api/demo/exit`).then((r) => r.ok(), () => false)));
  check("The demo accounts are deleted", removed.length === 4 && removed.every(Boolean));
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
