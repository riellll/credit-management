// Local-only check for two things. Analytics: months keep their own year in every
// time zone, a source used only long ago names its last month, and the month
// filter shows keyboard focus. This part runs in throwaway demo accounts. And
// deleting a user removes that person's data and nobody else's.
//
// The deletion part needs an admin, so it is skipped unless ADMIN_EMAILS names a
// made-up address (…@example.invalid), both for the app and here: in .env.local,
// or in the environment of both commands. It writes to the local database, only
// to rows of accounts it made itself, and removes them at the end.
//
//   node scripts/checks/analytics-and-user-delete.mjs [baseUrl] [--shots <folder>]

import crypto from "node:crypto";
import fs from "node:fs";
import { MongoClient, ObjectId } from "mongodb";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const firstLine = (e) => String(e?.message ?? e).split("\n")[0];

const browser = await chromium.launch();
const pageErrors = [];
const demos = [];

/** A fresh demo account, signed in through the app. */
async function demoAccount() {
  const context = await browser.newContext({ extraHTTPHeaders: { origin: BASE } });
  const response = await context.request.post(`${BASE}/api/auth/sign-in/anonymous`, { data: {} });
  if (!response.ok()) throw new Error(`no demo account: ${response.status()}`);
  demos.push(context);
  return { context, id: (await response.json()).user.id };
}

// ── Analytics ───────────────────────────────────────────────────────────────
// 14 months with gaps. Every month has a card row on the 1st, the day a wrong
// time zone moves, and a wallet row later on. Amounts stay under ₱1,000, which
// the page shows without rounding. The latest 12 start in a December, so two
// year labels sit side by side.
const DATA = [
  "2024-05", "2024-06", "2024-12", "2025-01", "2025-03", "2025-04", "2025-05",
  "2025-06", "2025-07", "2025-08", "2025-09", "2025-11", "2025-12", "2026-01",
].map((month, i) => ({ month, card: 101 + i * 7, own: 203 + i * 11 }));
const NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = ({ month }) => `${NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
const barsOf = (rows, only = null) =>
  rows.flatMap((d) => {
    const shown = !only || d === only;
    return [`${label(d)} credit card: ₱${shown ? d.card : 0}`, `${label(d)} bank, wallet & cash: ₱${shown ? d.own : 0}`];
  });

// Cash was only ever used in the oldest month, so it has no bar in the latest 12.
const CASH = { date: `${DATA[0].month}-10`, title: "Market", amount: 500 };

/** Replaces the sample data. `sets` is a list of [source, rows]. */
async function fill({ context }, sets) {
  const url = `${BASE}/api/transactions`;
  const { transactions } = await (await context.request.get(url)).json();
  for (const s of transactions) await context.request.delete(url, { data: { type: "statement", statement_id: s.id } });
  for (const [type, transactions] of sets) {
    const response = await context.request.post(url, {
      data: { transaction_name: `Check ${type}`, statement_type: type, transactions },
    });
    if (!response.ok()) throw new Error(`could not add rows: ${response.status()}`);
  }
}

const rows = (day, key) => DATA.map((d) => ({ date: `${d.month}-${day}`, title: "Groceries", amount: d[key] }));
const MAIN = [["credit_card", rows("01", "card")], ["wallet", rows("20", "own")], ["cash", [CASH]]];
// Cash fills the latest 12 months. The other source stopped before them, after
// three months listed out of order. Its rows are on the 1st, as above.
const stopped = (type) => [
  ["cash", DATA.slice(-12).map((d) => ({ date: `${d.month}-15`, title: "Market", amount: 100 }))],
  [type, ["2024-02", "2024-09", "2024-05"].map((m) => ({ date: `${m}-01`, title: "Groceries", amount: 50 }))],
];

async function open(storageState, options, path) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(40_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (m) => { if (/hydrat/i.test(m.text())) pageErrors.push(m.text().slice(0, 200)); });
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  if (path === "/analytics") await charted(page);
  return page;
}
/** A slow browser is "idle" before it asks for the transactions, so wait for a bar. */
const charted = (page) => page.locator('main [title*="credit card: "]').first().waitFor({ state: "attached" });
const barTitles = (page) =>
  page.locator('main [title*="credit card: "], main [title*="bank, wallet & cash: "]').evaluateAll((els) => els.map((el) => el.title));
const totalSpend = (page) => page.locator("main").getByText("Total Spend", { exact: true }).locator("xpath=../following-sibling::p[1]").innerText();

async function analytics(state, timezoneId) {
  const page = await open(state, { timezoneId }, "/analytics");
  const select = page.getByLabel("Month", { exact: true });
  const same = (name, got, want) => check(`${timezoneId}: ${name}`, String(got) === String(want), `got ${got}, expected ${want}`);

  same("the filter lists every month with its year, newest first",
    await select.locator("option").allInnerTexts(), ["All months", ...DATA.map(label).reverse()]);
  same("the chart shows the latest 12 months, two Januaries apart", await barTitles(page), barsOf(DATA.slice(-12)));
  check(`${timezoneId}: the subtitle says it is the latest 12`, await page.getByText("Latest 12 months, split by source", { exact: true }).isVisible());

  for (const month of ["2025-01", "2026-01"]) {
    const d = DATA.find((x) => x.month === month);
    await select.selectOption({ label: label(d) });
    same(`${label(d)} has only its own spending`, await totalSpend(page), `₱${d.card + d.own}`);
    same(`with ${label(d)} chosen the bars keep their place`, await barTitles(page), barsOf(DATA.slice(-12), d));
  }
  const old = DATA[1];
  await select.selectOption({ label: label(old) });
  same(`${label(old)}, older than the latest 12, still has its bar`, await barTitles(page), barsOf(DATA.slice(0, 2), old));
  const says = (text) => page.getByText(text, { exact: true }).isVisible();
  check(`${timezoneId}: the subtitle then no longer says it is the latest 12`, await says("Spend by month, split by source"));

  const none = "No spend data for the selected filters yet.";
  await page.locator("main").getByRole("button", { name: "Cash", exact: true }).click();
  check(`${timezoneId}: a month with no cash spending says there is none`, await says(none));
  await select.selectOption("all");
  same("cash last used before the latest 12 months still counts in the total", await totalSpend(page), `₱${CASH.amount}`);
  check(`${timezoneId}: the chart then names the month cash was last used, not that there is none`,
    (await says("No cash spending in the latest 12 months. Last used in May 2024.")) && !(await says(none)));
  await select.selectOption({ label: label(DATA[0]) });
  same("choosing that month shows its bar", await barTitles(page), [`${label(DATA[0])} credit card: ₱0`, `${label(DATA[0])} bank, wallet & cash: ₱${CASH.amount}`]);
  await page.context().close();
}

/** A source last used before the latest 12 months, and one never used at all. */
async function lastUsed(state, timezoneId, [stoppedName, unusedName]) {
  const page = await open(state, { timezoneId }, "/analytics");
  const choose = (name) => page.locator("main").getByRole("button", { name, exact: true }).click();
  const message = async () => (await page.locator("main").getByText(/^No .*spend/).allInnerTexts())[0];
  const same = (name, got, want) => check(`${timezoneId}: ${name}`, got === want, `got ${got}`);
  await choose(stoppedName);
  same(`${stoppedName}, used in three older months, names the newest`, await message(),
    `No ${stoppedName.toLowerCase()} spending in the latest 12 months. Last used in Sep 2024.`);
  // The ring must not show the colour of a source that has no spending.
  const ring = await page.locator("main svg circle[stroke^='#']").evaluateAll((els) => els.map((el) => el.getAttribute("stroke")));
  same(`${stoppedName} alone fills the ring with its own colour`, String(ring), stoppedName === "Credit card" ? "#36B76B" : "#F4A13A");
  await choose(unusedName);
  same(`${unusedName}, never used, names no month`, await message(), "No spend data for the selected filters yet.");
  await page.context().close();
}

/** The month filter shows the same keyboard outline as the buttons beside it. */
async function monthFocus(state, theme) {
  const page = await open(state, { colorScheme: theme }, "/analytics");
  await page.evaluate((t) => localStorage.setItem("theme", t), theme);
  await page.reload({ waitUntil: "networkidle" });
  await charted(page);
  const focused = async () => {
    await page.waitForTimeout(300); // the buttons animate their outline
    return page.evaluate(() => {
      const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(document.activeElement);
      return { on: document.activeElement.tagName, outline: outlineStyle === "none" ? "none" : `${outlineStyle} ${outlineWidth} ${outlineColor}` };
    });
  };
  await page.getByLabel("Month", { exact: true }).click();
  const clicked = await focused();
  check(`${theme}: a mouse click puts no outline on the month filter`, clicked.on === "SELECT" && clicked.outline === "none", JSON.stringify(clicked));
  await page.keyboard.press("Escape"); // closes the list
  await page.keyboard.press("ArrowDown");
  const keyed = await focused();
  check(`${theme}: a key press after the click brings the outline back`, keyed.on === "SELECT" && keyed.outline !== "none", JSON.stringify(keyed));
  await page.keyboard.press("Escape");
  await page.getByLabel("Month", { exact: true }).selectOption("all");
  await page.locator("main").getByRole("button", { name: "Cash", exact: true }).click();
  await page.keyboard.press("Tab");
  const filter = await focused();
  if (shots) await page.screenshot({ path: `${shots}/focus-${theme}.png` });
  await page.keyboard.press("Shift+Tab");
  const button = await focused();
  check(`${theme}: Tab shows the month filter with the outline its neighbours have`,
    filter.on === "SELECT" && button.on === "BUTTON" && filter.outline !== "none" && filter.outline === button.outline, JSON.stringify({ filter, button }));
  await page.context().close();
}

/** The dashboard's badges compare the last two months: Jan 2026 and Dec 2025. */
async function badges(state, timezoneId) {
  const page = await open(state, { timezoneId }, "/");
  const [prev, last] = DATA.slice(-2);
  const change = (a, b) => `${Math.abs(Math.round(((b - a) / a) * 100))}%`;
  const want = [change(prev.card + prev.own, last.card + last.own), change(prev.card, last.card), "0%"];
  await page.locator("main").getByText("vs last month").first().waitFor();
  const got = await page.locator("main").getByText("vs last month").locator("xpath=preceding-sibling::span").allInnerTexts();
  check(`${timezoneId}: the dashboard badges count the 1st in its own month`, String(got.map((t) => t.trim())) === String(want), `got ${got}, expected ${want}`);
  await page.context().close();
}

async function readable(state, theme) {
  const page = await open(state, { viewport: { width: 375, height: 812 }, colorScheme: theme }, "/analytics");
  await page.evaluate((t) => localStorage.setItem("theme", t), theme);
  await page.reload({ waitUntil: "networkidle" });
  await charted(page);
  await page.getByText("Monthly Overview").scrollIntoViewIfNeeded();
  const { labels, overlaps, sideways, dark } = await page.evaluate(() => {
    const texts = [...document.querySelectorAll("main span")].filter((el) => /^([A-Z][a-z]{2}|20\d\d)$/.test(el.textContent));
    const boxes = texts.map((el) => ({ text: el.textContent, box: el.getBoundingClientRect() }));
    const overlaps = [];
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
      if (a.box.bottom <= b.box.top || b.box.bottom <= a.box.top) return; // on different lines
      const gap = Math.max(b.box.left - a.box.right, a.box.left - b.box.right);
      if (gap < 1) overlaps.push(`${a.text}/${b.text} ${gap.toFixed(1)}px`);
    }));
    const main = document.querySelector("main");
    return {
      labels: boxes.map((b) => b.text), overlaps,
      sideways: Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth),
      dark: document.documentElement.classList.contains("dark"),
    };
  });
  const want = [];
  DATA.slice(-12).forEach((d, i, all) => {
    const [name, year] = label(d).split(" ");
    want.push(name);
    if (!i || year !== all[i - 1].month.slice(0, 4)) want.push(year);
  });
  check(`375px ${theme}: the year is under the first month and wherever it changes`, String(labels) === String(want), `got ${labels}`);
  check(`375px ${theme}: no labels touch and nothing scrolls sideways`, !overlaps.length && sideways <= 0 && dark === (theme === "dark"), `${overlaps}, ${sideways}px, dark ${dark}`);
  if (shots) {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${shots}/375-${theme}.png` });
  }
  await page.context().close();
}

// ── Deleting a user ─────────────────────────────────────────────────────────
function readEnv() {
  const env = {};
  const file = new URL("../../.env.local", import.meta.url);
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (m) env[m[1]] = m[2].trim();
    }
  }
  return { ...env, ...process.env };
}

async function deletion() {
  const env = readEnv();
  const email = (env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim()).find((e) => e.endsWith("@example.invalid"));
  const dbName = env.MONGODB_DB_NAME || "credit-management";
  const local = /^http:\/\/localhost(:\d+)?$/.test(BASE) && !/prod/i.test(dbName);
  if (!email || !env.MONGODB_URI || !env.BETTER_AUTH_SECRET || !local) {
    console.log("SKIP  Deleting a user: skipped, no test admin (…@example.invalid) in ADMIN_EMAILS");
    return;
  }

  const client = new MongoClient(env.MONGODB_URI);
  await client.connect();
  const db = client.db(dbName);
  const tag = `check-${crypto.randomUUID()}`;
  const adminId = new ObjectId();
  const victims = [];
  const countersOf = (user_id) => db.collection("chatusages").countDocuments({ user_id });

  try {
    // A run stopped before its cleanup leaves its admin behind, and the address
    // is unique. Only one of ours is removed: made-up address and `check-` name.
    for (const { _id } of await db.collection("user").find({ email, name: /^check-/ }).toArray()) {
      await db.collection("session").deleteMany({ userId: _id });
      await db.collection("user").deleteOne({ _id });
    }

    // Google sign-in cannot be automated, so the admin's session is written the
    // way seed-test-session.mjs does it.
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 600_000);
    const token = crypto.randomBytes(24).toString("base64url");
    await db.collection("user").insertOne({ _id: adminId, email, name: tag, emailVerified: true, isOnboarded: true, createdAt: now, updatedAt: now });
    await db.collection("session").insertOne({ token, userId: adminId, expiresAt, createdAt: now, updatedAt: now, userAgent: tag });
    const signature = crypto.createHmac("sha256", env.BETTER_AUTH_SECRET).update(token).digest("base64");
    const admin = { cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}` };

    const remove = async (id, headers = {}) => {
      const response = await fetch(`${BASE}/api/user/delete/${id}`, { method: "DELETE", headers, redirect: "manual" });
      return { status: response.status, body: await response.json().catch(() => ({})) };
    };
    const account = async () => {
      const demo = await demoAccount();
      victims.push(demo.id);
      await db.collection("chatusages").insertOne({ user_id: demo.id, period: tag, count: 3, updatedAt: now });
      await db.collection("cardpayments").insertOne({ user_id: demo.id, date: now, amount: 5000, occurrence: 0, statement_id: new ObjectId(), createdAt: now });
      await db.collection("account").insertOne({ userId: new ObjectId(demo.id), accountId: `${tag}-${demo.id}`, providerId: "google", createdAt: now, updatedAt: now });
      await db.collection("payments").insertOne({
        user_id: demo.id, plan: "pro", checkout_session_id: `${tag}-${demo.id}`, checkout_url: "https://example.invalid", amount: 39900,
        currency: "PHP", status: "pending", livemode: false, createdAt: now, updatedAt: now,
      });
      return demo;
    };
    const rows = async (id) => {
      const [user, sessions, accounts, transactions, cardPayments, counters, payments] = await Promise.all([
        db.collection("user").countDocuments({ _id: new ObjectId(id) }),
        db.collection("session").countDocuments({ userId: new ObjectId(id) }),
        db.collection("account").countDocuments({ userId: new ObjectId(id) }),
        db.collection("transactions").countDocuments({ user_id: id }),
        db.collection("cardpayments").countDocuments({ user_id: id }),
        countersOf(id),
        db.collection("payments").countDocuments({ user_id: id }),
      ]);
      return { user, sessions, accounts, transactions, cardPayments, counters, payments };
    };
    const text = JSON.stringify;
    const gone = { user: 0, sessions: 0, accounts: 0, transactions: 0, cardPayments: 0, counters: 0, payments: 1 };
    const [first, second, other] = await Promise.all([account(), account(), account()]);
    const had = await rows(first.id);
    const secondHad = await rows(second.id);
    const otherHad = await rows(other.id);
    check("The accounts to delete have something of everything", Object.values(had).every((n) => n > 0), text(had));

    const signedOut = await remove(first.id);
    check("Signed out: 401", signedOut.status === 401, text(signedOut));
    const cookies = (await other.context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    const asDemo = await remove(first.id, { cookie: cookies });
    check("A demo account: 403", asDemo.status === 403, text(asDemo));

    // A row of our own next to the shared counters, which would go with them.
    await db.collection("chatusages").insertOne({ user_id: "__free_global__", period: tag, count: 1, updatedAt: now });
    const shared = await countersOf("__free_global__");
    for (const id of ["__free_global__", "abc", "abcdefghijkl", `${first.id}0`]) {
      const { status } = await remove(id, admin);
      check(`The malformed id "${id.length === 25 ? "25 characters" : id}": 400`, status === 400, String(status));
    }
    check("The shared counters are still there", (await countersOf("__free_global__")) >= shared);
    check("None of that deleted anything", text(await rows(first.id)) === text(had), text(await rows(first.id)));

    // The response counts everything but the payments, which it keeps.
    const matches = (deleted, before) =>
      text(Object.entries({ ...deleted, payments: before.payments }).sort()) === text(Object.entries(before).sort());
    const done = await remove(first.id, admin);
    check("An admin deletes the user, and the response counts match", done.status === 200 && matches(done.body.deleted, had), `${text(done)}, had ${text(had)}`);
    check("Their data is gone and the payment is kept", text(await rows(first.id)) === text(gone), text(await rows(first.id)));

    const capitals = await remove(second.id.toUpperCase(), admin);
    check("The same id in capital letters deletes the same data", capitals.status === 200 && matches(capitals.body.deleted, secondHad) && text(await rows(second.id)) === text(gone), text(capitals));

    await db.collection("chatusages").insertOne({ user_id: first.id, period: tag, count: 1, updatedAt: now });
    const again = await remove(first.id, admin);
    check("Leftovers of a user already deleted can be cleared", again.status === 200 && again.body.deleted?.counters === 1 && again.body.deleted?.user === 0, text(again));

    check("Another account keeps everything", text(await rows(other.id)) === text(otherHad), text(await rows(other.id)));
  } finally {
    const ids = [adminId, ...victims.map((id) => new ObjectId(id))];
    await db.collection("payments").deleteMany({ user_id: { $in: victims } });
    await db.collection("chatusages").deleteMany({ $or: [{ period: tag }, { user_id: { $in: victims } }] });
    await db.collection("transactions").deleteMany({ user_id: { $in: victims } });
    await db.collection("cardpayments").deleteMany({ user_id: { $in: victims } });
    await db.collection("session").deleteMany({ userId: { $in: ids } });
    await db.collection("account").deleteMany({ userId: { $in: ids } });
    await db.collection("user").deleteMany({ _id: { $in: ids } });
    await client.close();
  }
}

try {
  const [state, cardStopped, walletStopped] = await Promise.all([MAIN, stopped("credit_card"), stopped("wallet")].map(async (sets) => {
    const demo = await demoAccount();
    await fill(demo, sets);
    return demo.context.storageState();
  }));
  const outcomes = await Promise.allSettled([
    // Los Angeles is where a date read as UTC lands on the day before.
    ...["America/Los_Angeles", "Asia/Manila"].map((zone) => analytics(state, zone).then(() => badges(state, zone))),
    ...["America/Los_Angeles", "Asia/Manila"].map((zone) =>
      lastUsed(cardStopped, zone, ["Credit card", "Wallet"]).then(() => lastUsed(walletStopped, zone, ["Wallet", "Credit card"]))),
    monthFocus(state, "light").then(() => monthFocus(state, "dark")),
    readable(state, "light").then(() => readable(state, "dark")),
    deletion(),
  ]);
  for (const o of outcomes) if (o.status === "rejected") check("The check ran to the end", false, firstLine(o.reason));
  check("No errors on the pages", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  check("The check ran to the end", false, firstLine(e));
} finally {
  // Deletes the demo accounts through the app. Those already gone answer 401.
  for (const context of demos) await context.request.post(`${BASE}/api/demo/exit`).catch(() => {});
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
