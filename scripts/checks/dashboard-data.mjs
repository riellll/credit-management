// Local-only check for what the dashboard and Billing say about dates: the
// Activity chart shows one week, both tables list the newest date first, a new
// row starts on the user's own date, and a slow payment is explained. Runs in a
// throwaway demo account, so it needs no seeded session, and deletes it at the
// end. Exact dates, plans and AI replies are answered in the browser; only the
// "old statement after a newer one" part saves rows.
//
//   node scripts/checks/dashboard-data.mjs [baseUrl] [--shots <folder>]

import { chromium } from "playwright";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const DESKTOP = { width: 1280, height: 900 };

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);

const browser = await chromium.launch();
const pageErrors = [];

async function open(storageState, options = {}) {
  const context = await browser.newContext({ viewport: DESKTOP, storageState, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(40_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  return page;
}

/** A YYYY-MM-DD date, `days` after the given one. */
function shift(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Answers the transaction list in the browser. `statements` is a list of row lists. */
const answer = (page, statements) =>
  page.route("**/api/transactions", (route) =>
    route.fulfill({
      json: {
        success: true,
        transactions: statements.map((rows, s) => ({
          id: `s${s}`, transaction_name: `Statement ${s}`, user_id: "x", type: "cash", createdAt: "", updatedAt: "",
          data: rows.map((row, i) => ({ _id: `${s}-${i}`, title: `Row ${s}-${i}`, post: null, amount: 100, type: "cash", ...row })),
        })),
      },
    }));

async function dashboard(page) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.getByText("Most Recent Transactions").waitFor();
}

// ── The Activity chart ──────────────────────────────────────────────────────
const activity = (page) => page.locator("main").getByText("Activity", { exact: true }).locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
/** Per day, Monday first: [credit card, wallet and cash]. */
async function bars(page) {
  const titles = await activity(page).locator('[title*="₱"]').evaluateAll((els) => els.map((el) => el.title));
  const amounts = titles.map((t) => Number(t.split("₱")[1]));
  return Array.from({ length: amounts.length / 2 }, (_, i) => [amounts[i * 2], amounts[i * 2 + 1]]);
}
const weekLabel = async (page) => (await activity(page).innerText()).match(/[A-Z][a-z]{2} \d+(?:, \d{4})? – .*\d{4}/)?.[0] ?? "no label";

/** `now` is a Sunday evening or morning on which UTC may already be, or still be, on another date. */
async function week(state, timezoneId, now, monday, label) {
  const page = await open(state, { timezoneId });
  await page.clock.setFixedTime(new Date(now));
  await answer(page, [
    [
      { date: shift(monday, -7), amount: 901, type: "credit_card" },
      { date: shift(monday, -1), amount: 902, type: "credit_card" },
      { date: monday, amount: 100, type: "credit_card" },
      { date: monday, amount: 40, type: "wallet" },
      { date: shift(monday, 6), amount: 70, type: "credit_card" },
    ],
    [
      { date: shift(monday, -16), amount: 903, type: "wallet" },
      { date: monday, amount: 5, type: "cash" },
      { date: shift(monday, 2), amount: 60, type: "wallet" },
      { date: shift(monday, 6), amount: 30, type: "cash" },
      { date: shift(monday, 7), amount: 904, type: "cash" },
      { date: shift(monday, 371), amount: 905, type: "credit_card" },
      { date: null, amount: 906, type: "cash" },
    ],
  ]);
  await dashboard(page);
  const where = `${timezoneId}, week of ${monday}`;
  same(`${where}: the test's clock is on the Sunday`, await page.evaluate(() => new Date().toLocaleDateString("en-CA")), shift(monday, 6));
  same(`${where}: the bars are that week only, per day and source`, await bars(page), [[100, 45], [0, 0], [0, 60], [0, 0], [0, 0], [0, 0], [70, 30]]);
  same(`${where}: the label shows the week`, await weekLabel(page), label);
  await page.context().close();
}

/** Wednesday 16 December 2026, with rows that are missing, late or mistyped. */
async function whichWeek(state) {
  const page = await open(state, { timezoneId: "Asia/Manila" });
  await page.clock.setFixedTime(new Date("2026-12-16T04:00:00Z"));
  const show = async (rows) => {
    await page.unroute("**/api/transactions");
    await answer(page, rows.length ? [rows] : []);
    await dashboard(page);
  };
  const isEmpty = async (name, message) => {
    const text = await activity(page).innerText();
    check(name, text.includes(message) && !/this week/i.test(text) && (await bars(page)).length === 0 && (await weekLabel(page)) === "no label", text);
  };

  await show([{ date: "2026-12-02", amount: 80 }, { date: "2027-12-15", amount: 999 }]);
  same("A row dated next year does not take over the chart", [await weekLabel(page), (await bars(page))[2]], ["Nov 30 – Dec 6, 2026", [0, 80]]);
  await show([{ date: "2026-12-09", amount: 80 }, { date: "2026-12-17", amount: 999 }]);
  same("Nor does a row dated tomorrow", await weekLabel(page), "Dec 7 – 13, 2026");
  await show([{ date: "2026-12-09", amount: 80 }, { date: "2026-12-16", amount: null }]);
  same("A week with no spending in it is passed over", await weekLabel(page), "Dec 7 – 13, 2026");
  await show([{ date: "2027-12-15", amount: 999 }]);
  await isEmpty("With only future rows, the chart says to check their dates", "No spending dated up to today. Check the dates of your transactions.");
  await show([]);
  await isEmpty("With no rows, it says there is nothing yet", "No spend data yet. Upload a PDF bank statement to get started.");
  await page.context().close();
}

// ── The two tables ──────────────────────────────────────────────────────────
/** [date, title] per row. The date is column 2 on the dashboard and 3 on /transactions. */
const listed = (page, dateColumn) =>
  page.locator("main tbody tr").evaluateAll((rows, c) => rows.map((r) => [r.cells[c - 1].innerText.trim(), r.cells[0].innerText.trim()]), dateColumn);

async function transactionsPage(page) {
  await page.goto(`${BASE}/transactions`, { waitUntil: "domcontentloaded" });
  await page.locator("main tbody tr").first().waitFor();
}
/** Every row, going through all the table's pages. */
async function everyRow(page) {
  const rows = await listed(page, 3);
  const next = page.locator("main .w-8.h-8").last();
  while ((await next.count()) && (await next.isEnabled())) {
    await next.click();
    rows.push(...(await listed(page, 3)));
  }
  return rows;
}
const newestFirst = (rows) => rows.toSorted((a, b) => (a[0] === b[0] ? 0 : a[0] === "—" ? 1 : b[0] === "—" ? -1 : a[0] < b[0] ? 1 : -1));

async function oldStatementLast(state) {
  const page = await open(state);
  await dashboard(page);
  const saved = await page.evaluate(async () => {
    const send = (transaction_name, transactions) =>
      fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transaction_name, statement_type: "credit_card", transactions }),
      }).then((r) => r.ok);
    const days = (month) => Array.from({ length: 28 }, (_, i) => ({ date: `${month}-${String(28 - i).padStart(2, "0")}`, title: `Old ${month} ${i}`, amount: 10 + i }));
    const ok = (await send("Newer", days("2024-06"))) && (await send("Older", days("2023-06")));
    const { transactions } = await (await fetch("/api/transactions", { cache: "no-store" })).json();
    return ok && transactions.flatMap((s) => s.data.map((t) => ({ row: [t.date, t.title], type: t.type })));
  });
  check("Two old statements were saved after newer rows", saved && saved.length > 100, String(saved?.length));
  // What the server sent, in its order, then sorted without disturbing equal dates.
  const want = newestFirst(saved.map((s) => s.row));
  await dashboard(page);
  same("/: the 50 rows are the newest, newest first", await listed(page, 2), want.slice(0, 50));
  if (shots) await page.screenshot({ path: `${shots}/dashboard.png` });

  await transactionsPage(page);
  same("/transactions: newest first, from one page to the next", await everyRow(page), want);
  const main = page.locator("main");
  await main.getByRole("button", { name: "Credit Card", exact: true }).click();
  same("/transactions: still so with a source", await everyRow(page), newestFirst(saved.filter((s) => s.type === "credit_card").map((s) => s.row)));
  await page.getByPlaceholder("Search transactions...").fill("-06-1");
  const found = await everyRow(page);
  same("/transactions: still so with search", found, newestFirst(found));
  check("/transactions: the search reached both statements", found.some(([d]) => d.startsWith("2023")) && found.some(([d]) => d.startsWith("2024")));
  await page.getByPlaceholder("Search transactions...").fill("");
  await main.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("button", { name: "Last 30 days" }).click();
  const recent = await everyRow(page);
  check("/transactions: still so with Last 30 days", recent.length > 1 && recent.length < want.length && JSON.stringify(recent) === JSON.stringify(want.filter((r) => recent.some((x) => x[0] === r[0]))), JSON.stringify(recent));
  await page.context().close();
}

async function noDateLast(state) {
  const page = await open(state);
  await answer(page, [
    [{ date: null, title: "none 1" }, { date: "2025-03-01", title: "old" }, { date: "2026-01-02", title: "tie 1" }],
    [{ date: "2026-01-02", title: "tie 2" }, { date: null, title: "none 2" }, { date: "2026-02-01", title: "newest" }, { date: "2026-01-02", title: "tie 3" }],
  ]);
  const want = ["newest", "tie 1", "tie 2", "tie 3", "old", "none 1", "none 2"];
  await dashboard(page);
  same("/: no date comes last, equal dates keep their order", (await listed(page, 2)).map((r) => r[1]), want);
  await transactionsPage(page);
  same("/transactions: no date comes last, equal dates keep their order", (await listed(page, 3)).map((r) => r[1]), want);
  await page.context().close();
}

// ── Today, and the AI panel ─────────────────────────────────────────────────
async function defaultDate(state, timezoneId, now, today) {
  const page = await open(state, { timezoneId });
  await page.clock.setFixedTime(new Date(now));
  let sent = null;
  await page.route("**/api/chat", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { provider: "claude" } });
    sent = route.request().postDataJSON().messages.at(-1).content;
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: `${JSON.stringify({ type: "proposal", proposal: { description: "Taho", amount: 25, type: "cash" } })}\n`,
    });
  });
  await dashboard(page);
  await page.getByRole("button", { name: "Add Manually" }).click();
  same(`${timezoneId}: Add Manually starts on today's date there`, await page.locator('input[type="date"]').first().inputValue(), today);
  await page.reload({ waitUntil: "domcontentloaded" });

  // By keyboard: the development build floats a badge of its own over this button.
  await page.getByRole("button", { name: "Open AI assistant" }).press("Enter");
  const panel = page.locator("aside").filter({ has: page.getByRole("button", { name: "Close assistant" }) });
  const buttons = await panel.locator("button").filter({ has: page.locator("p") }).allInnerTexts();
  same(`${timezoneId}: the AI panel offers three things, none of them income`, buttons.map((t) => t.split("\n").filter((l) => l.trim()).slice(-2)), [
    ["Spending Summary", "Analyze total spend by category"],
    ["Spending by Source", "Break down spending by card, wallet, and cash"],
    ["Unusual Activity", "Flag large or irregular transactions"],
  ]);
  check(`${timezoneId}: no "income" is left in the AI panel`, !/income/i.test(await panel.innerText()));
  await panel.locator("button").filter({ has: page.locator("p") }).nth(1).click();
  same(`${timezoneId}: an AI proposal with no date gets today's date there`, await panel.locator('input[type="date"]').inputValue(), today);
  same(`${timezoneId}: choosing the button sends its name`, sent, "Spending by Source");
  await page.context().close();
}

// ── A slow payment ──────────────────────────────────────────────────────────
const SLOW = "We haven't received confirmation of your payment yet. This can take a few minutes, so please don't pay again.";
const slow = (page) => page.getByText(SLOW, { exact: true });
const confirming = (page) => page.getByText("Confirming your payment with PayMongo…", { exact: true });
const again = (page) => page.getByRole("button", { name: "Check again" });

/** The pay button, whatever it says at the moment. */
const pay = (page) => page.locator("main").getByRole("button", { name: /^(Upgrade to Pro|Extend Pro pass|Confirming your payment…|Waiting for your payment|Checkout is disabled in the demo)$/ });
const payIs = async (page, name, text, usable) =>
  same(`Pay button, ${name}`, [await pay(page).innerText(), (await pay(page).isEnabled()) ? "enabled" : "disabled"], [text, usable]);
/** Presses it by mouse and by keyboard, even when it is disabled. */
async function tryToPay(page) {
  await pay(page).click({ force: true });
  await page.waitForTimeout(200);
  await pay(page).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
}

/** Opens Billing with a clock that can be moved on, and a plan that can be changed. */
async function billing(state, query, options, plan = "free") {
  const page = await open(state, options);
  const account = { plan, checkouts: 0 };
  const chat = { daily: 5, monthly: 50 };
  await page.route("**/api/billing/status", (route) =>
    route.fulfill({
      json: {
        plan: account.plan, planName: "Spendwise Pro", amount: 39900, currency: "PHP", paidAt: null,
        expiresAt: account.plan === "free" ? null : new Date(Date.now() + 30 * 864e5).toISOString(),
        limits: chat, proLimits: chat, freeLimits: chat, durationDays: 30,
      },
    }));
  // Never the real one: a request here is only counted.
  await page.route("**/api/checkout", (route) => {
    account.checkouts += route.request().method() === "POST" ? 1 : 0;
    return route.fulfill({ status: 503, json: { error: "No checkout in this check." } });
  });
  await page.clock.install();
  await page.goto(`${BASE}/billing${query}`, { waitUntil: "domcontentloaded" });
  await page.locator("main").getByText({ free: "FREE", demo: "DEMO" }[plan], { exact: true }).waitFor();
  return { page, account };
}

async function slowPayment(state) {
  const { page, account } = await billing(state, "?status=success");
  await confirming(page).waitFor();
  const status = await page.locator("main").getByRole("status").elementHandle();
  check("Billing: no slow message at first", !(await slow(page).isVisible()));
  await payIs(page, "while confirming", "Confirming your payment…", "disabled");
  await tryToPay(page);
  await page.clock.runFor(10_000);
  check("Billing: still confirming after 10 seconds", (await confirming(page).isVisible()) && !(await slow(page).isVisible()));
  await page.clock.runFor(11_000);
  await slow(page).waitFor({ timeout: 5_000 });
  check("Billing: after 20 seconds the slow message replaces it", !(await confirming(page).isVisible()));
  // Only text added to a status element that was already there is announced.
  check("Billing: the message is announced to screen readers", (await status.innerText()).trim() === SLOW && (await status.evaluate((el) => el.isConnected)));
  await payIs(page, "while the payment is slow", "Waiting for your payment", "disabled");
  await tryToPay(page);

  for (let i = 0; i < 40 && !(await again(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await confirming(page).waitFor({ timeout: 5_000 });
  check("Billing: Check again, by keyboard, confirms again", !(await slow(page).isVisible()) && !(await again(page).isVisible()));
  await payIs(page, "after Check again", "Confirming your payment…", "disabled");
  await page.clock.runFor(21_000);
  await slow(page).waitFor({ timeout: 5_000 });
  await page.keyboard.press("Tab");
  check("Billing: the message returns, one Tab from Check again", await again(page).evaluate((el) => el === document.activeElement));

  await again(page).click();
  await confirming(page).waitFor({ timeout: 5_000 });
  await tryToPay(page);
  same("Pay button: no checkout was started while it was locked", account.checkouts, 0);
  account.plan = "pro";
  await page.clock.runFor(4_000);
  await page.locator("main").getByText("PRO", { exact: true }).waitFor({ timeout: 5_000 });
  await page.clock.runFor(25_000);
  check("Billing: once Pro is on, both messages are gone", !(await confirming(page).isVisible()) && !(await slow(page).isVisible()));
  await payIs(page, "once Pro is on", "Extend Pro pass", "enabled");
  await page.context().close();
}

async function proWhileWaiting(state) {
  const { page, account } = await billing(state, "?status=success");
  await confirming(page).waitFor();
  await page.clock.runFor(21_000);
  await slow(page).waitFor({ timeout: 5_000 });
  account.plan = "pro";
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange"))); // back to the tab
  await page.locator("main").getByText("PRO", { exact: true }).waitFor({ timeout: 5_000 });
  await slow(page).waitFor({ state: "hidden", timeout: 5_000 });
  check("Billing: Pro found on returning to the tab clears the message", !(await confirming(page).isVisible()));
  await page.context().close();
}

/** A payment can fail, so the lock must not outlive the page they landed on. */
async function leaveByMenu(state, from) {
  const { page, account } = await billing(state, "?status=success");
  await confirming(page).waitFor();
  if (from === "slow") await page.clock.runFor(21_000);
  await { confirming, slow }[from](page).waitFor({ timeout: 5_000 });
  await page.locator("#main-menu").getByRole("link", { name: "Billing" }).click();
  await page.waitForURL((u) => u.pathname === "/billing" && !u.search);
  await page.clock.runFor(25_000);
  await payIs(page, `after choosing Billing in the menu (${from})`, "Upgrade to Pro", "enabled");
  await pay(page).click();
  await page.getByText("No checkout in this check.").waitFor();
  same(`Pay button: it then starts a checkout, once (${from})`, account.checkouts, 1);
  await page.context().close();
}

async function notShown(state, query, plan) {
  const { page, account } = await billing(state, query, {}, plan);
  await page.clock.runFor(25_000);
  await page.waitForTimeout(300);
  check(`Billing: nobody else sees it (/billing${query}, ${plan})`, !(await slow(page).isVisible()) && !(await confirming(page).isVisible()));
  if (plan === "demo") await payIs(page, "in a demo account", "Checkout is disabled in the demo", "disabled");
  else {
    await payIs(page, `on /billing${query}`, "Upgrade to Pro", "enabled");
    await pay(page).click();
    await page.getByText("No checkout in this check.").waitFor();
    same(`Pay button: it starts a checkout, once (/billing${query})`, account.checkouts, 1);
  }
  await page.context().close();
}

// ── On a phone ──────────────────────────────────────────────────────────────
async function phone(state, colorScheme) {
  const options = { viewport: { width: 375, height: 812 }, colorScheme };
  const fits = async (page, what) => {
    const over = await page.evaluate(() => {
      const main = document.querySelector("main");
      return Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth);
    });
    check(`375px, ${colorScheme}: ${what} fits`, over <= 0, `${over}px too wide`);
  };
  const shot = async (page, name) => {
    await page.waitForTimeout(1200);
    if (shots) await page.screenshot({ path: `${shots}/${name}-${colorScheme}.png` });
  };
  const home = await open(state, options);
  await home.addInitScript((t) => localStorage.setItem("theme", t), colorScheme);
  await home.clock.setFixedTime(new Date("2027-01-02T04:00:00Z"));
  await answer(home, [[{ date: "2026-12-29", amount: 1250, type: "credit_card" }, { date: "2026-12-31", amount: 640 }]]);
  await dashboard(home);
  same(`375px, ${colorScheme}: the longest week label is there`, await weekLabel(home), "Dec 28, 2026 – Jan 3, 2027");
  await fits(home, "the chart's label");
  await activity(home).scrollIntoViewIfNeeded();
  await shot(home, "phone-chart");
  await home.context().close();

  const { page } = await billing(state, "?status=success", options);
  await page.evaluate((t) => localStorage.setItem("theme", t), colorScheme);
  await page.reload({ waitUntil: "domcontentloaded" });
  await confirming(page).waitFor();
  await page.clock.runFor(21_000);
  await slow(page).waitFor({ timeout: 5_000 });
  await fits(page, "the payment message");
  await shot(page, "phone-payment");
  await page.context().close();
}

const context = await browser.newContext({ viewport: DESKTOP });
const main = await context.newPage();
try {
  await main.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await main.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });
  await main.getByText(/total transactions/i).first().waitFor();
  const state = await context.storageState();

  const parts = {
    "the week in Los Angeles": async () => {
      await week(state, "America/Los_Angeles", "2026-12-28T05:00:00Z", "2026-12-21", "Dec 21 – 27, 2026");
      await week(state, "America/Los_Angeles", "2027-01-04T05:00:00Z", "2026-12-28", "Dec 28, 2026 – Jan 3, 2027");
    },
    "the week in Manila": async () => {
      await week(state, "Asia/Manila", "2026-12-26T23:00:00Z", "2026-12-21", "Dec 21 – 27, 2026");
      await week(state, "Asia/Manila", "2027-01-02T23:00:00Z", "2026-12-28", "Dec 28, 2026 – Jan 3, 2027");
    },
    "which week": () => whichWeek(state),
    "old statement last": () => oldStatementLast(state),
    "no date last": () => noDateLast(state),
    "today in Manila": () => defaultDate(state, "Asia/Manila", "2026-12-27T23:00:00Z", "2026-12-28"),
    "today in Los Angeles": () => defaultDate(state, "America/Los_Angeles", "2026-12-28T05:00:00Z", "2026-12-27"),
    "slow payment": () => slowPayment(state),
    "Pro while waiting": () => proWhileWaiting(state),
    "leaving a locked page": async () => {
      await leaveByMenu(state, "confirming");
      await leaveByMenu(state, "slow");
    },
    "message not shown": async () => {
      await notShown(state, "", "free");
      await notShown(state, "?status=cancelled", "free");
      await notShown(state, "?status=success", "demo");
    },
    "phone, light": () => phone(state, "light"),
    "phone, dark": () => phone(state, "dark"),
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
