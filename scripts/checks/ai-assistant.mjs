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
  const save = async () => {
    await modal.getByRole("button", { name: /^Save \d/ }).click();
    await modal.getByRole("button", { name: "Close", exact: true }).waitFor();
    // Falls back to the whole form, so that a missing status fails and does not stop the check.
    const status = modal.getByRole("status");
    const at = (await status.count()) ? status : modal;
    return { text: (await at.innerText()).trim(), ticks: await modal.locator('polyline[points="20 6 9 17 4 12"], .lucide-check').count() };
  };
  await fill(0, 25);
  const first = await save();
  same(`Add Manually${name}: a new row is added`, first, { text: "1 transaction added.", ticks: 1 });
  await modal.getByRole("button", { name: "Add another transaction" }).click();
  await fill(1, 35);
  const why = "same date, amount and type.";
  const mixed = await save();
  same(`Add Manually${name}: one new and one existing`, mixed, { text: `1 transaction added. 1 was skipped: you already have a transaction with the ${why}`, ticks: 1 });
  await shot(page, `manual-mixed-${options.colorScheme ?? "desktop"}`);
  await fill(0, 1); // the form can be saved again once something in it changes
  await fill(0, 25);
  const none = await save();
  same(`Add Manually${name}: only existing rows, so no tick`, none, { text: `Nothing was added: you already have transactions with the ${why}`, ticks: 0 });
  if (options.viewport) {
    const box = await modal.getByText(/^Nothing was added/).boundingBox();
    check(`Add Manually${name}: the message fits`, !!box && box.x >= 0 && box.x + box.width <= options.viewport.width, JSON.stringify(box));
  }
  await shot(page, `manual-none-${options.colorScheme ?? "desktop"}`);
  same(`Add Manually${name}: each row is stored once`, await stored(page, day), ["25 wallet", "35 wallet"]);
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
    "the page updates": () => pageUpdates(state),
    "Add Manually": () => addManually(state),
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
