// Local-only check for the AI assistant and "Add Manually": they say when a
// transaction was not added, the page behind them updates, the assistant is told
// the user's own date, and the scheduled jobs stay closed. Runs in a throwaway
// demo account, so it needs no seeded session, and deletes it at the end. The
// AI's replies are answered in the browser; the rows are really saved.
//
// Giving back failed messages is checked only when every message fails, that is
// with Claude answering demo chat and a key that does not work:
//
//   DEMO_AI_PROVIDER=claude npx next dev -p 3100   (and a placeholder ANTHROPIC_API_KEY)
//
// It leaves the demo accounts' shared count for the day 10 higher.
//
//   node scripts/checks/ai-assistant.mjs [baseUrl] [--shots <folder>]

import { chromium } from "playwright";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const DESKTOP = { width: 1280, height: 900 };
const PROPOSED = "Proposed transaction — review & confirm";
const ADDED = "Added to your transactions";
const NOT_ADDED = "Not added";

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);

const browser = await chromium.launch();
const pageErrors = [];

/** The dashboard with the assistant open. `chat.reply` is what the AI proposes next. */
async function open(storageState, options = {}, prepare = null) {
  const context = await browser.newContext({ viewport: DESKTOP, storageState, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  const chat = { reply: [], sent: null };
  await page.route("**/api/chat", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { provider: "claude" } });
    chat.sent = route.request().postDataJSON();
    if (chat.error) return route.fulfill({ status: 429, json: { error: chat.error } });
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: chat.reply.map((proposal) => `${JSON.stringify({ type: "proposal", proposal })}\n`).join(""),
    });
  });
  await prepare?.(page);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.getByText("Most Recent Transactions").waitFor();
  // By keyboard: the development build floats a badge of its own over this button.
  await page.getByRole("button", { name: "Open AI assistant" }).press("Enter");
  const panel = page.locator("aside").filter({ has: page.getByRole("button", { name: "Close assistant" }) });
  return { page, panel, chat };
}

const cash = (date, amount, description = "Coffee", type = "cash") => ({ date, description, amount, type });

const descriptions = (panel) => panel.getByPlaceholder("Description", { exact: true });
const card = (panel, n) => descriptions(panel).nth(n).locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
const button = (scope, name) => scope.getByRole("button", { name, exact: true });

/** Asks the assistant, and waits for the cards it proposes. */
async function propose({ page, panel, chat }, proposals) {
  chat.reply = proposals;
  const cards = await descriptions(panel).count();
  await panel.getByPlaceholder(/^Ask about your transactions/).fill("Please add this");
  await page.keyboard.press("Enter");
  await descriptions(panel).nth(cards + proposals.length - 1).waitFor();
  return cards;
}

const settled = (scope) => scope.getByText(/^Saving…$/).waitFor({ state: "detached" });
/** What the card's heading says, once it is not saving. */
async function says(panel, n) {
  await settled(card(panel, n));
  return (await card(panel, n).innerText()).split("\n")[0].trim();
}
const is = async (name, panel, n, want) => check(name, (await says(panel, n)).toLowerCase() === want.toLowerCase(), await says(panel, n));

/** Whether the whole element is inside the part of the chat that shows. Waits for any scrolling to end. */
async function visible(panel, locator) {
  await panel.page().waitForTimeout(900);
  const [box, feed] = [await locator.boundingBox(), await panel.locator(".overflow-y-auto").boundingBox()];
  return !!box && box.y >= feed.y - 1 && box.y + box.height <= feed.y + feed.height + 1;
}
const notice = (panel, n) => card(panel, n).getByRole("status");

/** The rows the server holds on a date: "50 cash", sorted. */
const stored = (page, date) =>
  page.evaluate(async (date) => {
    const { transactions } = await (await fetch("/api/transactions", { cache: "no-store" })).json();
    return transactions.flatMap((s) => s.data).filter((t) => t.date === date).map((t) => `${t.amount} ${t.type}`).sort();
  }, date);

const shot = async (page, name) => {
  await page.waitForTimeout(900);
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

// ── One card at a time ──────────────────────────────────────────────────────
async function duplicate(state) {
  const app = await open(state);
  const { page, panel } = app;
  const day = "2024-03-05";
  await propose(app, [cash(day, 50)]);
  await button(card(panel, 0), "Confirm").click();
  await is("A new row is called added", panel, 0, ADDED);

  await propose(app, [cash(day, 50, "Another coffee")]);
  const status = await card(panel, 1).getByRole("status").elementHandle({ timeout: 1000 }).catch(() => null);
  await button(card(panel, 1), "Confirm").click();
  await is("The same row again is not", panel, 1, NOT_ADDED);
  const reason = "You already have a ₱50.00 cash transaction on this date.";
  check("The card says why", (await card(panel, 1).innerText()).includes(reason));
  // Only text added to a status element that was already there is announced.
  check("Both are announced to screen readers", !!status && (await status.evaluate((el) => el.isConnected && el.innerText)).includes(reason));
  same("One such row is stored", await stored(page, day), ["50 cash"]);
  same("There is nothing to confirm until the card is edited", await button(card(panel, 1), "Confirm").count(), 0);

  await descriptions(panel).nth(1).fill("Second coffee");
  check("Editing the description brings Confirm back", await button(card(panel, 1), "Confirm").isVisible());
  await is("and the card is a proposal again", panel, 1, PROPOSED);
  await card(panel, 1).locator('input[type="number"]').fill("1065.5");
  await button(card(panel, 1), "Confirm").click();
  await is("With another amount it is added", panel, 1, ADDED);
  same("and stored", await stored(page, day), ["1065.5 cash", "50 cash"]);

  await propose(app, [cash(day, 1065.5), cash(day, 70), cash(day, 80, "Load", "wallet")]);
  await button(card(panel, 2), "Confirm").click();
  await is("A duplicate in a longer reply is not added", panel, 2, NOT_ADDED);
  check("Thousands are written with a comma", (await card(panel, 2).innerText()).includes("₱1,065.50 cash"));
  check("Confirm All leaves the skipped card out", await button(panel, "Confirm All (2)").isVisible());
  await card(panel, 2).locator("select").selectOption("wallet");
  check("and counts it once it is edited", await button(panel, "Confirm All (3)").isVisible());
  await page.context().close();
}

// ── Confirm All ─────────────────────────────────────────────────────────────
async function confirmAll(state) {
  const app = await open(state);
  const { page, panel } = app;
  const [day, other] = ["2024-04-10", "2024-04-11"];
  await propose(app, [cash(day, 50)]);
  await button(card(panel, 0), "Confirm").click();
  await is("Confirm All: the first row is there", panel, 0, ADDED);
  // The dates are mixed, as the server saves the rows date by date.
  await propose(app, [cash(day, 75), cash(other, 20), cash(day, 50), cash(day, 75)]);
  await button(panel, "Confirm All (4)").click();
  const got = [];
  for (const n of [1, 2, 3, 4]) got.push((await says(panel, n)).toLowerCase());
  same("Confirm All: only the row that was there is not added", got, [ADDED, ADDED, NOT_ADDED, ADDED].map((t) => t.toLowerCase()));
  same("Confirm All: the stored rows match the cards", [await stored(page, day), await stored(page, other)], [["50 cash", "75 cash", "75 cash"], ["20 cash"]]);
  await page.context().close();
}

// ── A failed save ───────────────────────────────────────────────────────────
async function failedSave(state) {
  const app = await open(state);
  const { page, panel } = app;
  const day = "2024-05-15";
  let answer = "fail";
  let release;
  const held = new Promise((r) => (release = r));
  await page.route("**/api/transactions/manual", async (route) => {
    if (answer === "fail") return route.fulfill({ status: 500, json: { error: "Failed to save transactions" } });
    if (answer === "slow") await held;
    return route.continue();
  });
  await propose(app, [cash(day, 30), cash(day, 40)]);
  await button(card(panel, 0), "Confirm").click();
  await card(panel, 0).getByText("Failed to save transactions").waitFor();
  await is("A failed save is not called added", panel, 0, PROPOSED);
  same("and nothing is stored", await stored(page, day), []);

  answer = "slow";
  await button(card(panel, 0), "Confirm").click();
  await button(card(panel, 0), "Saving…").waitFor();
  check("While a card is saving, another one cannot be dismissed", await button(card(panel, 1), "Dismiss").isDisabled());
  check("nor can the conversation be cleared", await button(panel, "New conversation").isDisabled());
  release();
  await is("Trying again adds it", panel, 0, ADDED);
  await is("and leaves the other card alone", panel, 1, PROPOSED);
  same("and stores it once", await stored(page, day), ["30 cash"]);
  check("The other card can be dismissed again", await button(card(panel, 1), "Dismiss").isEnabled());
  await page.context().close();
}

// ── What stays in view, and the keyboard ────────────────────────────────────
async function staysInView(state, month, options = {}, name = "desktop") {
  const app = await open(state, options);
  const { page, panel, chat } = app;
  const day = `${month}-01`;
  await propose(app, [cash(day, 50)]);
  await button(card(panel, 0), "Confirm").click();
  await is(`In view, ${name}: the first row is there`, panel, 0, ADDED);

  await propose(app, [cash(day, 50), cash(day, 1), cash(day, 2), cash(day, 3)]);
  check(`In view, ${name}: new cards scroll the chat to its end`, await visible(panel, button(card(panel, 4), "Confirm")));
  await button(card(panel, 1), "Confirm").click();
  await is(`In view, ${name}: the first of four is a duplicate`, panel, 1, NOT_ADDED);
  check(`In view, ${name}: its "Not added" is in view`, await visible(panel, notice(panel, 1)));
  if (name !== "desktop") await shot(page, `one-of-four-${name}`);
  await descriptions(panel).nth(1).pressSequentially("x");
  check(`In view, ${name}: and typing in the card does not scroll it away`, await visible(panel, notice(panel, 1)));

  await propose(app, [cash(day, 50), cash(day, 4), cash(day, 50.5), cash(day, 6)]);
  await panel.getByRole("button", { name: "Confirm All (4)" }).last().click();
  await is(`In view, ${name}: Confirm All leaves out the first`, panel, 5, NOT_ADDED);
  check(`In view, ${name}: Confirm All brings "Not added" into view`, await visible(panel, notice(panel, 5)));
  if (name !== "desktop") await shot(page, `confirm-all-${name}`);

  chat.error = "The AI is busy right now.";
  await panel.getByPlaceholder(/^Ask about your transactions/).fill("Hello");
  await page.keyboard.press("Enter");
  await panel.getByText(chat.error).waitFor();
  check(`In view, ${name}: a failed message scrolls to its error`, await visible(panel, panel.getByText(chat.error)));
  await page.context().close();
}

async function keyboard(state) {
  const app = await open(state);
  const { page, panel } = app;
  const day = "2024-11-01";
  const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
  const input = panel.getByPlaceholder(/^Ask about your transactions/);
  await propose(app, [cash(day, 50)]);
  await button(card(panel, 0), "Confirm").press("Enter");
  await is("Keyboard: the first row is added", panel, 0, ADDED);
  await propose(app, [cash(day, 50), cash(day, 50), cash(day, 50)]);
  await button(card(panel, 1), "Confirm").press("Enter");
  await is("Keyboard: the second is not", panel, 1, NOT_ADDED);
  check("Keyboard: the focus moves to that card's description", await focused(descriptions(panel).nth(1)));
  await button(card(panel, 2), "Confirm").click();
  await is("With the mouse: not added either", panel, 2, NOT_ADDED);
  check("With the mouse: no field is focused, which would open a phone's keyboard", !(await focused(descriptions(panel).nth(2))));

  let release;
  const held = new Promise((r) => (release = r));
  await page.route("**/api/transactions/manual", async (route) => {
    await held;
    return route.continue();
  });
  await button(card(panel, 3), "Confirm").press("Enter");
  await button(card(panel, 3), "Saving…").waitFor();
  await input.focus();
  release();
  await is("Keyboard: a third one is not added", panel, 3, NOT_ADDED);
  check("Keyboard: the focus is left alone if the user moved on", await focused(input));
  await page.context().close();
}

// ── The page behind the panel, and the date sent ────────────────────────────
async function pageUpdates(state) {
  // 7:00 AM on 28 December in Manila, when it is still the 27th in UTC.
  const app = await open(state, { timezoneId: "Asia/Manila" }, (page) => page.clock.setFixedTime(new Date("2026-12-27T23:00:00Z")));
  const { page, panel, chat } = app;
  const row = page.locator("main tbody tr").filter({ hasText: "Puto bumbong" });
  await page.evaluate(() => (window.notReloaded = true));
  // Far ahead, so that it is among the newest rows whenever this runs.
  await propose(app, [cash("2099-12-28", 61, "Puto bumbong")]);
  same("The assistant is sent the user's own date", chat.sent.today, "2026-12-28");
  same("The new row is not in the table yet", await row.count(), 0);
  await button(card(panel, 0), "Confirm").click();
  const shown = await row.first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  check("Once confirmed, it is in the table without a reload", shown && (await page.evaluate(() => window.notReloaded === true)));
  await page.context().close();
}

// ── Add Manually ────────────────────────────────────────────────────────────
async function addManually(state, options = {}, name = "", day = "2024-06-20") {
  const { page, panel } = await open(state, options, (page) => page.addInitScript((t) => localStorage.setItem("theme", t), options.colorScheme ?? "light"));
  await button(panel, "Close assistant").press("Enter");
  if (options.viewport) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Add Manually" }).click();
  const modal = page.locator("div.fixed").filter({ hasText: "Add Transactions Manually" }).last();
  const fill = async (n, amount) => {
    await modal.locator('input[type="date"]').nth(n).fill(day);
    await modal.getByPlaceholder("e.g. Groceries").nth(n).fill("Taho");
    await modal.getByPlaceholder("0.00").nth(n).fill(String(amount));
  };
  const amounts = () => modal.getByPlaceholder("0.00").evaluateAll((els) => els.map((el) => el.value));
  const saveButton = modal.getByRole("button", { name: /^Save \d/ });
  let sent = null;
  await page.route("**/api/transactions/manual", (route) => {
    sent = route.request().postDataJSON().transactions.map((t) => t.amount);
    return route.continue();
  });
  const save = async () => {
    await saveButton.click();
    await modal.getByRole("button", { name: "Close", exact: true }).waitFor();
    // Falls back to the whole form, so that a missing status fails and does not stop the check.
    const status = modal.getByRole("status");
    const at = (await status.count()) ? status : modal;
    return { text: (await at.innerText()).trim(), ticks: await modal.locator('polyline[points="20 6 9 17 4 12"], .lucide-check').count() };
  };
  await fill(0, 25);
  const first = await save();
  same(`Add Manually${name}: a new row is added`, first, { text: "1 transaction added.", ticks: 1 });
  same(`Add Manually${name}: the added row leaves the form`, await amounts(), [""]);
  await modal.getByRole("button", { name: "Add another transaction" }).click();
  check(`Add Manually${name}: adding a row clears the message and brings Save back`, (await saveButton.isVisible()) && !(await modal.innerText()).includes("added."));
  // An existing row between two new ones, to see that the right one stays.
  await modal.getByRole("button", { name: "Add another transaction" }).click();
  await fill(0, 35);
  await fill(1, 25);
  await fill(2, 45);
  const why = "same date, amount and type.";
  const mixed = await save();
  same(`Add Manually${name}: one new and one existing`, mixed, { text: `2 transactions added. 1 was skipped: you already have a transaction with the ${why}`, ticks: 1 });
  await shot(page, `manual-mixed-${options.colorScheme ?? "desktop"}`);
  same(`Add Manually${name}: only the skipped row stays`, await amounts(), ["25"]);
  await modal.getByRole("button", { name: "Add another transaction" }).click();
  await fill(1, 45);
  const none = await save();
  same(`Add Manually${name}: rows that were added are not sent again`, sent, [25, 45]);
  same(`Add Manually${name}: both skipped rows stay`, await amounts(), ["25", "45"]);
  same(`Add Manually${name}: only existing rows, so no tick`, none, { text: `Nothing was added: you already have transactions with the ${why}`, ticks: 0 });
  if (options.viewport) {
    const box = await modal.getByText(/^Nothing was added/).boundingBox();
    check(`Add Manually${name}: the message fits`, !!box && box.x >= 0 && box.x + box.width <= options.viewport.width, JSON.stringify(box));
  }
  await shot(page, `manual-none-${options.colorScheme ?? "desktop"}`);
  await modal.getByTitle("Remove row").first().click();
  check(`Add Manually${name}: removing a row clears the message`, !(await modal.innerText()).includes("Nothing was added"));
  same(`Add Manually${name}: the row that is left was skipped, so there is no Save until it is corrected`, await saveButton.count(), 0);
  await fill(0, 55);
  same(`Add Manually${name}: a skipped row can be corrected`, (await save()).text, "1 transaction added.");
  same(`Add Manually${name}: each row is stored once`, await stored(page, day), ["25 wallet", "35 wallet", "45 wallet", "55 wallet"]);
  await page.context().close();
}

/** Twelve rows, more than the form can show at once. The answers are made here. */
async function longForm(state, options = {}, name = "desktop") {
  const { page, panel } = await open(state, options);
  await button(panel, "Close assistant").press("Enter");
  if (options.viewport) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Add Manually" }).click();
  const modal = page.locator("div.fixed").filter({ hasText: "Add Transactions Manually" }).last();
  let reply;
  let loads = 0;
  await page.route("**/api/transactions/manual", (route) => route.fulfill(reply));
  page.on("request", (r) => (loads += r.method() === "GET" && new URL(r.url()).pathname === "/api/transactions" ? 1 : 0));
  for (let n = 0; n < 12; n++) {
    if (n) await modal.getByRole("button", { name: "Add another transaction" }).click();
    await modal.getByPlaceholder("e.g. Groceries").nth(n).fill("Taho");
    await modal.getByPlaceholder("0.00").nth(n).fill("25");
  }
  const rows = modal.locator(".overflow-y-auto");
  check(`Long form, ${name}: the rows do not all fit`, await rows.evaluate((el) => el.scrollHeight > el.clientHeight));
  /** Whether the whole message shows, with the rows at their start and at their end. */
  const shows = async (text) => {
    const message = modal.getByText(text);
    await message.waitFor();
    const seen = [];
    for (const end of [false, true]) {
      await rows.evaluate((el, end) => el.scrollTo(0, end ? el.scrollHeight : 0), end);
      seen.push(await message.evaluate((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        return [top + 2, bottom - 2].every((y) => el.contains(document.elementFromPoint((left + right) / 2, y)) || document.elementFromPoint(left + 4, y) === el);
      }));
    }
    return seen;
  };
  const save = modal.getByRole("button", { name: /^Save \d/ });

  reply = { status: 502, contentType: "text/html", body: "<html>Bad gateway</html>" };
  loads = 0;
  await save.click();
  same(`Long form, ${name}: an answer that is not JSON reads "Save failed", in view`, await shows(/^Save failed$/), [true, true]);
  for (let i = 0; i < 50 && !loads; i++) await page.waitForTimeout(100);
  check(`Long form, ${name}: the page is refreshed after a failed save`, loads > 0);
  await shot(page, `long-failed-${name}`);

  reply = { status: 201, json: { success: true, results: Array(12).fill({ status: "duplicate" }), groups: [] } };
  await save.click();
  same(`Long form, ${name}: the result is in view`, await shows(/^Nothing was added/), [true, true]);
  await shot(page, `long-skipped-${name}`);
  await page.context().close();
}

// ── On a phone ──────────────────────────────────────────────────────────────
async function phone(state, colorScheme, month) {
  const options = { viewport: { width: 375, height: 812 }, colorScheme };
  const app = await open(state, options, (page) => page.addInitScript((t) => localStorage.setItem("theme", t), colorScheme));
  const { page, panel } = app;
  const day = `${month}-01`;
  await propose(app, [cash(day, 12345.67, "Rent", "wallet")]);
  await button(card(panel, 0), "Confirm").click();
  await is(`375px, ${colorScheme}: the row is added`, panel, 0, ADDED);
  await propose(app, [cash(day, 12345.67, "Rent", "wallet")]);
  await button(card(panel, 1), "Confirm").click();
  await is(`375px, ${colorScheme}: the duplicate is not`, panel, 1, NOT_ADDED);
  const over = await card(panel, 1).evaluate((el) => Math.max(el.scrollWidth - el.clientWidth, el.getBoundingClientRect().right - innerWidth));
  check(`375px, ${colorScheme}: the card fits`, over <= 0, `${over}px too wide`);
  await shot(page, `card-${colorScheme}`);
  await page.context().close();
  await addManually(state, options, ` at 375px, ${colorScheme}`, `${month}-02`);
}

// ── The scheduled jobs ──────────────────────────────────────────────────────
/** Only ever with a wrong secret: the right one would run the jobs. */
async function scheduledJobs() {
  for (const path of ["/api/cron/billing-reminders", "/api/cron/demo-cleanup"]) {
    // 64 characters is what a job's own secret has; the rest are other lengths.
    const wrong = [null, "", "Bearer", "Bearer ", "wrong", ...[1, 32, 43, 63, 64, 65].map((n) => `Bearer ${"x".repeat(n)}`), `Bearer ${"é".repeat(64)}`, `Bearer ${"é".repeat(32)}`];
    const got = [];
    for (const authorization of wrong) {
      got.push((await fetch(BASE + path, { headers: authorization === null ? {} : { authorization } })).status);
    }
    same(`${path}: closed without the secret`, [...new Set(got)], [401]);
  }
}

// ── Failed messages are given back ──────────────────────────────────────────
async function failedMessages(page) {
  const send = () =>
    page.evaluate(async () => {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }) });
      return { status: r.status, error: (await r.json().catch(() => null))?.error ?? "" };
    });
  const { provider } = await page.evaluate(async () => (await fetch("/api/chat", { cache: "no-store" })).json());
  const failed = (r) => r.status === 401 && r.error.includes("invalid API key");
  const first = provider === "claude" ? await send() : null;
  if (!first || !failed(first)) {
    console.log(`SKIP  Giving back failed messages: needs DEMO_AI_PROVIDER=claude and a placeholder ANTHROPIC_API_KEY (${first ? `the AI answered ${first.status}` : `demo chat is on ${provider}`})`);
    return;
  }
  const answers = [first];
  for (let i = 0; i < 5; i++) answers.push(...(await Promise.all(Array.from({ length: 5 }, send))));
  // 10 given back, then the 10 a demo account has.
  same("Ten failed messages are given back and the next ten count, five at a time", answers.filter(failed).length, 20);
  const refused = answers.filter((r) => !failed(r));
  check("Then the daily limit refuses", refused.length === 6 && refused.every((r) => r.status === 429 && r.error.includes("daily limit of 10")), JSON.stringify(refused));
}

const context = await browser.newContext({ viewport: DESKTOP });
const main = await context.newPage();
try {
  await main.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await main.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });
  await main.getByText(/total transactions/i).first().waitFor();
  const state = await context.storageState();

  const parts = {
    "failed messages": () => failedMessages(main),
    "one card at a time": () => duplicate(state),
    "Confirm All": () => confirmAll(state),
    "a failed save": () => failedSave(state),
    "in view": () => staysInView(state, "2024-09"),
    "in view on a phone": () => staysInView(state, "2024-10", { viewport: { width: 375, height: 812 } }, "phone"),
    "the keyboard": () => keyboard(state),
    "the page updates": () => pageUpdates(state),
    "Add Manually": () => addManually(state),
    "a long form": () => longForm(state),
    "a long form on a phone": () => longForm(state, { viewport: { width: 375, height: 812 } }, "phone"),
    "phone, light": () => phone(state, "light", "2024-07"),
    "phone, dark": () => phone(state, "dark", "2024-08"),
    "scheduled jobs": () => scheduledJobs(),
  };
  // A few at a time: all at once is slower on a small machine.
  const queue = Object.entries(parts);
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let part; (part = queue.shift()); ) {
      await part[1]().catch((e) => check(`${part[0]}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
    }
  }));
  check("No errors on the pages", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  check("The check ran to the end", false, String(e.message ?? e).split("\n")[0]);
} finally {
  await main.evaluate(() => fetch("/api/demo/exit", { method: "POST" })).catch(() => {});
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
