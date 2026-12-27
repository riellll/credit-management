// Local-only check for the "Last 30 days" filter on /transactions: which dates
// it lets through, in time zones on both sides of UTC, and how it works together
// with search, the source filter and the page numbers. Runs in a throwaway demo
// account, so it needs no seeded session, and deletes it at the end. The rows on
// the edges of the window are added in the browser; the server never sees them.
//
//   node scripts/checks/last-30-days.mjs [baseUrl] [--headed] [--shots <folder>]

import { chromium } from "playwright";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const headed = args.includes("--headed");
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const DESKTOP = { width: 1280, height: 800 };
const EMPTY = "No transactions in the last 30 days.";

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch(headed ? { channel: "msedge", headless: false, slowMo: 250 } : {});
const pageErrors = [];

async function open(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(40_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  return page;
}
const toggleOn = (page) => page.getByRole("button", { name: "Last 30 days" });
const pressed = (page) => toggleOn(page).getAttribute("aria-pressed");
const results = async (page) => parseInt(await page.locator("main").getByText(/^\d+ results$/).innerText(), 10);
const source = (page, name) => page.locator("main").getByRole("button", { name, exact: true });
const loaded = async (page) => {
  await page.goto(`${BASE}/transactions`, { waitUntil: "domcontentloaded" });
  await page.locator("main tbody tr").first().waitFor();
};
const cells = (page, column) => page.locator(`main tbody tr td:nth-child(${column})`).allInnerTexts();

/** The dates in the table, on every page of it. */
async function allDates(page) {
  const dates = await cells(page, 3);
  const next = page.locator("main .w-8.h-8").last();
  while ((await next.count()) && (await next.isEnabled())) {
    await next.click();
    dates.push(...(await cells(page, 3)));
  }
  return dates;
}

/** A YYYY-MM-DD date, `days` after the given one. */
function shift(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ── With the demo account's own rows ────────────────────────────────────────
async function demoRows(context) {
  const page = await open(context);
  await loaded(page);
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  const header = page.locator("main h1 + p");
  const cards = page.locator("main .grid").first();
  const totals = async () => `${await header.innerText()} ${await cards.innerText()}`;

  const before = { results: await results(page), totals: await totals() };
  check("The filter starts off", (await pressed(page)) === "false");

  // Page 2 first, so that going back to page 1 can be seen.
  await page.locator("main").getByRole("button", { name: "2", exact: true }).click();
  await page.getByText("Showing 26–").waitFor();
  await toggleOn(page).click();
  const on = await results(page);
  check("Turning it on shows fewer rows, but some", on > 0 && on < before.results, `${before.results} → ${on}`);
  check("It says that it is on", (await pressed(page)) === "true");
  check("Turning it on goes back to the first page", (await page.locator("main tbody tr").count()) === Math.min(on, 25));
  check("The totals and the header stay as they were", (await totals()) === before.totals, await totals());
  if (shots) await page.screenshot({ path: `${shots}/on.png` });

  const dates = await allDates(page);
  const outside = dates.filter((d) => d < shift(today, -29) || d > today);
  check("Every date is in the last 30 days", dates.length === on && !outside.length, `${dates.length} of ${on}, outside: ${outside}`);

  await source(page, "Cash").click();
  const cash = await results(page);
  const sources = await cells(page, 5);
  check("It works together with a source", cash > 0 && cash < on && sources.every((s) => s === "Cash"), `${cash}: ${sources}`);
  await source(page, "All").click();

  const search = page.getByPlaceholder("Search transactions...");
  const [title] = await cells(page, 1);
  await search.fill(title.trim());
  const found = await results(page);
  const titles = await cells(page, 1);
  check("It works together with search", found > 0 && found <= on && titles.every((t) => t.toLowerCase().includes(title.trim().toLowerCase())), `${title}: ${titles}`);
  await search.fill("zzzz-no-match");
  check("With nothing to show, it says so", await page.getByText(EMPTY).isVisible());
  if (shots) await page.screenshot({ path: `${shots}/empty.png` });
  await search.fill("");

  await toggleOn(page).focus();
  await page.keyboard.press("Space");
  check("The keyboard turns it off, and every row is back", (await pressed(page)) === "false" && (await results(page)) === before.results);
  await page.close();
}

// ── The edges of the window ─────────────────────────────────────────────────
// `now` is a moment when the date there is not the date in UTC, which is when a
// wrong conversion moves the window by a day.
async function edges(state, timezoneId, now, today) {
  const context = await browser.newContext({ viewport: DESKTOP, storageState: state, timezoneId });
  const page = await open(context);
  await page.clock.setFixedTime(new Date(now));
  const rows = [
    ["today", today, true],
    ["29 days ago", shift(today, -29), true],
    ["30 days ago", shift(today, -30), false],
    ["tomorrow", shift(today, 1), false],
    ["no date", null, false],
    ["an impossible date", "2026-02-31", false],
  ];
  await page.route("**/api/transactions", (route) =>
    route.fulfill({
      json: {
        success: true,
        transactions: [{
          id: "edges", transaction_name: "Edges", user_id: "x", type: "cash", createdAt: now, updatedAt: now,
          data: rows.map(([title, date], i) => ({ _id: String(i), title, date, post: null, amount: 100, type: "cash" })),
        }],
      },
    }));
  await loaded(page);
  const local = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  await toggleOn(page).click();
  const shown = (await cells(page, 1)).map((t) => t.trim());
  check(`${timezoneId}: the test's clock is right`, local === today, local);
  for (const [title, date, expected] of rows)
    check(`${timezoneId}: ${title} (${date ?? "none"}) is ${expected ? "shown" : "hidden"}`, shown.includes(title) === expected, String(shown));
  await context.close();
}

// ── Fitting on the screen ───────────────────────────────────────────────────
async function fits(state, width, colorScheme) {
  const context = await browser.newContext({ viewport: { width, height: 812 }, storageState: state, colorScheme });
  const page = await open(context);
  await loaded(page);
  await toggleOn(page).click();
  const { wider, search } = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { wider: main.scrollWidth - main.clientWidth, search: document.querySelector("main input").getBoundingClientRect().width };
  });
  check(`${width}px wide: nothing runs off the side`, wider <= 0, `${wider}px`);
  check(`${width}px wide: the search box keeps room to type`, search >= 120, `${Math.round(search)}px`);
  if (shots) await page.waitForTimeout(1500).then(() => page.screenshot({ path: `${shots}/${width}.png` }));
  await context.close();
}

const context = await browser.newContext({ viewport: DESKTOP });
const main = await open(context);
try {
  await main.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await main.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });
  await main.getByText(/total transactions/i).first().waitFor();
  const state = await context.storageState();

  const outcomes = await Promise.allSettled([
    demoRows(context),
    // 1 March 00:30 in Manila is still 28 February in UTC.
    edges(state, "Asia/Manila", "2026-02-28T16:30:00Z", "2026-03-01"),
    // 31 December 20:00 in Los Angeles is already 1 January in UTC.
    edges(state, "America/Los_Angeles", "2027-01-01T04:00:00Z", "2026-12-31"),
    fits(state, 375, "light").then(() => fits(state, 768, "light")),
    fits(state, 1024, "dark").then(() => fits(state, 1280, "dark")),
  ]);
  for (const o of outcomes) if (o.status === "rejected") check("The check ran to the end", false, String(o.reason?.message ?? o.reason).split("\n")[0]);

  check("No errors on the pages", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  check("The check ran to the end", false, String(e.message ?? e).split("\n")[0]);
} finally {
  await main.evaluate(() => fetch("/api/demo/exit", { method: "POST" })).catch(() => {});
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
