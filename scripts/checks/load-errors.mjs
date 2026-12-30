// Local-only check for what the app shows when transactions fail to load, load
// slowly, fail to refresh, or are not there at all, for text wrapping in the
// transaction tables, and for the info icons on Analytics. Runs in a throwaway
// demo account, so it needs no seeded session, and deletes it at the end.
// Failures are made in the browser; the server never sees them.
//
//   node scripts/checks/load-errors.mjs [baseUrl] [--headed]

import { chromium } from "playwright";

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const headed = process.argv.includes("--headed");
const PAGES = ["/", "/transactions", "/reports"];
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 375, height: 812 };
const SLOW_MS = 3000;

const ERROR = "Couldn't load your transactions";
// What an account with no transactions shows. "₱0" and "₱0.00", but not "₱0.50".
const LOOKS_EMPTY = "₱0(?!\\d|\\.\\d*[1-9])|get started|No statements yet";

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const settled = (promise) => promise.then(() => true, () => false);

const browser = await chromium.launch(headed ? { channel: "msedge", headless: false, slowMo: 250 } : {});
const pageErrors = [];

async function newPage(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(40_000); // generous, as the other checks may be running too
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  return page;
}

/** Decides how GET /api/transactions is answered: "ok", "fail", "slow" or "empty". */
async function control(page, mode) {
  const api = { mode, loads: 0 };
  await page.route("**/api/transactions", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    api.loads++;
    if (api.mode === "fail") return route.fulfill({ status: 500, json: { success: false, error: "SECRET-DETAIL" } });
    if (api.mode === "empty") return route.fulfill({ json: { success: true, transactions: [] } });
    if (api.mode === "slow") await new Promise((done) => setTimeout(done, SLOW_MS));
    return route.fallback().catch(() => {});
  });
  return api;
}

const open = async (page, path) => {
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  await page.locator("main h1").waitFor();
};
const rowsOn = (page, path) => page.locator(path === "/reports" ? 'main [title="Delete statement"]' : "main tbody tr").first();
/** Where keyboard focus is: "h1", "body" and so on, and whether it shows an outline. */
const focus = (page) =>
  page.evaluate(() => ({ on: document.activeElement.tagName.toLowerCase(), outline: getComputedStyle(document.activeElement).outlineStyle }));
/** How much wider the focused element is than its own text, in px. */
const spareWidth = (page) =>
  page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.activeElement);
    return document.activeElement.getBoundingClientRect().width - range.getBoundingClientRect().width;
  });
/** The notice for a failed refresh. */
const noticeOn = (page) => page.locator("main").getByRole("status").filter({ hasText: "Your transactions may be out of date. We couldn't refresh them." });
/** Whether nothing covers or hides the middle of an element. */
const inView = (locator) =>
  locator.evaluate((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
const looksEmpty = (page) =>
  page.evaluate((pattern) => document.body.innerText.match(new RegExp(pattern, "gi")), LOOKS_EMPTY);

// ── A failed load, and trying again ─────────────────────────────────────────
async function failedLoad(context, path) {
  const page = await newPage(context);
  const api = await control(page, "fail");
  await open(page, path);
  const alert = page.locator("main").getByRole("alert");
  const retry = alert.getByRole("button");
  const menu = page.locator("#main-menu");

  await alert.waitFor();
  const text = await alert.innerText();
  check(`${path}: a failed load is stated, with Try again`, text.includes(ERROR) && /nothing has been deleted/i.test(text) && text.includes("Try again"), text);
  check(`${path}: a failed load does not look empty`, !(await looksEmpty(page)), String(await looksEmpty(page)));
  const charts = await page.locator('main [title^="Credit card:"], main table').count();
  check(`${path}: a failed load shows no chart, table or total`, !charts && !/Total Spend/i.test(await page.locator("main").innerText()));
  check(`${path}: a failed first load does not show the refresh notice too`, !(await noticeOn(page).count()));
  check(`${path}: the technical error is not shown`, !(await page.locator("body").innerText()).includes("SECRET-DETAIL"));

  check(`${path}: the menu says the statements couldn't be loaded`, await menu.getByText("Couldn't load your statements").isVisible());
  const exports = [menu.getByRole("button", { name: "Export Data" })];
  if (path === "/") exports.push(page.locator("main").getByRole("button", { name: "Export", exact: true }));
  check(`${path}: Export is off`, (await Promise.all(exports.map((b) => b.isDisabled()))).every(Boolean));
  for (const [name, heading] of [["Upload PDF / CSV", "Upload Bank Statement"], ["Add Manually", "Add Transactions Manually"]]) {
    await menu.getByRole("button", { name }).click();
    const title = page.getByText(heading, { exact: true });
    check(`${path}: ${name} still opens`, await settled(title.waitFor()));
    await page.mouse.click(3, 3); // the window's own backdrop
    await title.waitFor({ state: "hidden" });
  }

  // Fails again: the message must be there the whole time.
  await page.evaluate(() => {
    window.sameLoad = true;
    window.alertGone = false;
    new MutationObserver(() => { if (!document.querySelector('main [role="alert"]')) window.alertGone = true; })
      .observe(document.body, { childList: true, subtree: true });
  });
  const loadsBefore = api.loads;
  await retry.click();
  check(`${path}: Try again shows that it is working`, await settled(alert.getByText("Trying again…").waitFor({ timeout: 3000 })));
  await alert.getByText("Try again", { exact: true }).waitFor();
  check(`${path}: failing again keeps the message`, api.loads > loadsBefore && !(await page.evaluate(() => window.alertGone)));

  api.mode = "ok";
  await retry.focus();
  await page.keyboard.press("Enter");
  check(`${path}: one press loads the real data, without a page reload`, (await settled(rowsOn(page, path).waitFor())) && (await page.evaluate(() => window.sameLoad === true)));
  check(`${path}: then the message is gone and Export is on`, !(await alert.count()) && (await Promise.all(exports.map((b) => b.isEnabled()))).every(Boolean));

  const { on } = await focus(page);
  const spare = await spareWidth(page);
  check(`${path}: the heading's outline is no wider than its words`, on === "h1" && spare < 2, `${spare}px wider`);
  await page.keyboard.press("Tab");
  const next = await page.evaluate(() => Boolean(document.activeElement.closest("main")));
  check(`${path}: by keyboard, focus goes to the heading and Tab into the page`, on === "h1" && next, `focus on ${on}`);

  await page.close();
}

// ── Focus when the keyboard was not used ────────────────────────────────────
async function pointerRetry(context, name, press) {
  const page = await newPage(context);
  const api = await control(page, "fail");
  await open(page, "/reports");
  const retry = page.locator("main").getByRole("alert").getByRole("button");
  await retry.waitFor();
  api.mode = "ok";
  await press(retry);
  await rowsOn(page, "/reports").waitFor();
  const { on, outline } = await focus(page);
  check(`Try again by ${name}: focus goes to the heading, with no outline`, on === "h1" && outline === "none", `${on}, outline ${outline}`);
  await page.close();
}

/** A press while the app is already retrying by itself must still count. */
async function pressWhileRetrying(context) {
  const page = await newPage(context);
  const api = await control(page, "fail");
  await open(page, "/transactions");
  const button = page.locator("main").getByRole("alert").getByRole("button");
  await page.locator("main").getByRole("alert").getByText("Try again", { exact: true }).waitFor();
  await page.locator("#main-menu").getByRole("link", { name: "Reports" }).click();
  await page.locator("main h1", { hasText: "Reports" }).waitFor();
  await button.getByText("Trying again…").waitFor();
  await button.focus();
  await page.keyboard.press("Enter");
  const during = await button.innerText();
  api.mode = "ok";
  await rowsOn(page, "/reports").waitFor();
  const { on } = await focus(page);
  check("Try again pressed during an automatic retry: focus goes to the heading", during === "Trying again…" && on === "h1", `"${during}", focus on ${on}`);
  await page.close();
}

async function reconnect(context) {
  const page = await newPage(context);
  const api = await control(page, "fail");
  await open(page, "/transactions");
  const alert = page.locator("main").getByRole("alert");
  // An earlier press that failed must not count once data arrives by itself.
  await alert.getByRole("button").click();
  await alert.getByText("Trying again…").waitFor();
  await alert.getByText("Try again", { exact: true }).waitFor();
  api.mode = "ok";
  await page.evaluate(() => { dispatchEvent(new Event("offline")); dispatchEvent(new Event("online")); });
  const loaded = await settled(rowsOn(page, "/transactions").waitFor());
  const { on } = await focus(page);
  check("Reconnecting loads the data by itself, and does not move focus", loaded && on !== "h1", `loaded ${loaded}, focus on ${on}`);
  await page.close();
}

// ── A failed refresh, with data already on screen ───────────────────────────
async function failedRefresh(context, path) {
  const page = await newPage(context);
  const api = await control(page, "ok");
  await open(page, path);
  await rowsOn(page, path).waitFor();

  // Adding a transaction refreshes the list; this refresh fails.
  api.mode = "fail";
  await page.evaluate(() => {
    window.rowsGone = false;
    window.rowsWatch = setInterval(() => {
      if (!document.querySelector('main tbody tr, main [title="Delete statement"]')) window.rowsGone = true;
    }, 50);
  });
  await page.locator("#main-menu").getByRole("button", { name: "Add Manually" }).click();
  // A date for each page, or the second one would count as a duplicate.
  // The dashboard lists the 50 newest dates, so there it has to be today's.
  const date = path === "/"
    ? await page.evaluate(() => new Date().toLocaleDateString("en-CA"))
    : `2026-01-0${PAGES.indexOf(path) + 1}`;
  await page.locator('input[type="date"]').fill(date);
  const added = `Check ${path}`;
  await page.getByPlaceholder("e.g. Groceries").fill(added);
  await page.getByPlaceholder("0.00").fill("12.34");
  const start = api.loads;
  await page.getByRole("button", { name: "Save 1 transaction" }).click();
  // The first attempt and the app's three automatic retries.
  for (let i = 0; i < 150 && api.loads < start + 4; i++) await page.waitForTimeout(100);
  await page.waitForTimeout(500);
  check(
    `${path}: a failed refresh leaves the rows on screen`,
    api.loads === start + 4 && !(await page.evaluate(() => window.rowsGone)) && !(await page.locator("main").getByRole("alert").count()),
    `${api.loads - start} loads`
  );
  const notice = noticeOn(page);
  check(`${path}: a failed refresh is stated`, await settled(notice.waitFor({ timeout: 5000 })));

  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.locator("main").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  check(`${path}: the notice stays in view at the bottom of the page`, await inView(notice));
  const retry = page.locator("main").getByRole("button", { name: /^Try/ });
  await page.evaluate(() => {
    window.noticeGone = false;
    new MutationObserver(() => { if (!/may be out of date/.test(document.querySelector("main").innerText)) window.noticeGone = true; })
      .observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await retry.focus();
  await page.keyboard.press("Enter");
  await retry.getByText("Trying again…").waitFor();
  await retry.getByText("Try again", { exact: true }).waitFor();
  const stayed = !(await page.evaluate(() => window.noticeGone || window.rowsGone));
  check(`${path}: failing again keeps the notice, the rows and the focus`, stayed && (await retry.evaluate((el) => el === document.activeElement)));

  api.mode = "ok";
  await page.keyboard.press("Enter");
  const gone = await settled(notice.waitFor({ state: "hidden" }));
  const { on } = await focus(page);
  const spare = await spareWidth(page);
  check(`${path}: once a refresh works the notice is gone, and focus is on the heading`, gone && on === "h1" && spare < 2, `gone ${gone}, focus on ${on}, ${spare}px wider`);
  if (path === "/transactions") await page.getByPlaceholder("Search transactions...").fill(added);
  if (path === "/reports") await page.locator('main [role="button"]', { hasText: date }).first().click();
  check(`${path}: then the new transaction is listed`, await settled(page.locator("main").getByText(added, { exact: true }).first().waitFor({ timeout: 5000 })));
  await page.close();
}

/** A row deleted far down the page: the notice must be seen from there. */
async function failedRefreshAfterDelete(context) {
  const page = await newPage(context);
  const api = await control(page, "ok");
  await open(page, "/transactions");
  await rowsOn(page, "/transactions").waitFor();
  api.mode = "fail";
  await page.getByTitle("Delete transaction").nth(20).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const notice = noticeOn(page);
  await notice.waitFor();
  await page.getByText("Delete transaction?").waitFor({ state: "hidden" });
  const scroll = () => page.locator("main").evaluate((el) => el.scrollTop);
  const before = await scroll();
  check("After a delete far down the page, the notice is in view", before > 100 && (await inView(notice)), `scrolled ${before}px`);

  // Going back up by keyboard, the notice must not cover the focused button.
  await page.getByTitle("Delete transaction").nth(20).focus();
  let covered = 0;
  for (let i = 0; i < 18; i++) {
    await page.keyboard.press("Shift+Tab");
    if (!(await inView(page.locator(":focus")))) covered++;
  }
  check("The notice does not cover what the keyboard reaches", !covered, `${covered} of 18 covered`);

  api.mode = "ok";
  await page.locator("main").evaluate((el, top) => el.scrollTo(0, top), before);
  // Not `click()`, which scrolls the page first even when the button is in view.
  const { x, y } = await page.locator("main").getByRole("button", { name: "Try again" }).boundingBox();
  await page.mouse.click(x + 10, y + 10);
  await notice.waitFor({ state: "hidden" });
  const after = await scroll();
  check("Try again there by mouse does not jump to the top of the page", Math.abs(after - before) < 150, `from ${before}px to ${after}px`);
  await page.close();
}

// ── Text wrapping in the tables ─────────────────────────────────────────────
async function tables(context) {
  const page = await newPage(context);
  // The longest contents likely, so the columns are as tight as they get.
  await page.route("**/api/transactions", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const s of body.transactions) {
      s.transaction_name = "A long statement name, as banks like to give.pdf";
      for (const t of s.data) Object.assign(t, { title: "A long description that has to be cut short", amount: 123456.78, post: t.date, type: "credit_card" });
    }
    await route.fulfill({ json: body });
  });
  for (const path of PAGES) {
    await page.setViewportSize(DESKTOP);
    await open(page, path);
    await page.locator("main tbody tr").first().waitFor();
    for (const width of [375, 1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(300);
      const { cells, wrapped, sideways, deletes } = await page.evaluate(() => {
        const lines = (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        };
        const all = [...document.querySelectorAll("main tbody td > span")];
        const box = document.querySelector("main table").parentElement.getBoundingClientRect();
        return {
          cells: all.length,
          wrapped: all.filter((el) => lines(el) > 1).length,
          sideways: document.documentElement.scrollWidth > innerWidth,
          deletes: [...document.querySelectorAll('main [title="Delete transaction"]')].map((b) => b.getBoundingClientRect().right <= box.right),
        };
      });
      check(`${path} at ${width}px: dates, sources and amounts stay on one line`, cells > 0 && !wrapped && !sideways, `${wrapped} of ${cells} wrap, page scrolls sideways ${sideways}`);
      if (path === "/transactions" && width >= 1024) check(`${path} at ${width}px: the delete buttons are in view`, deletes.length > 0 && deletes.every(Boolean));
    }
  }
  await page.close();
}

// ── A slow load ─────────────────────────────────────────────────────────────
async function slowLoad(context, path) {
  const page = await newPage(context);
  await control(page, "slow");
  await page.addInitScript((pattern) => {
    window.sawEmpty = [];
    window.sawLoading = false;
    const look = () => {
      const text = document.body?.innerText ?? "";
      const match = text.match(new RegExp(pattern, "i"));
      if (match) window.sawEmpty.push(match[0]);
      if (document.querySelector("main") && /Loading/.test(text)) window.sawLoading = true;
      requestAnimationFrame(look);
    };
    look();
  }, LOOKS_EMPTY);
  await open(page, path);
  await rowsOn(page, path).waitFor();
  const { sawEmpty, sawLoading } = await page.evaluate(() => ({ sawEmpty: window.sawEmpty, sawLoading: window.sawLoading }));
  check(`${path}: a slow load says it is loading, and never looks empty`, sawLoading && !sawEmpty.length, sawEmpty[0]);
  check(`${path}: a normal load shows no refresh notice`, !(await noticeOn(page).count()));
  check(`${path}: a first load does not move focus`, (await focus(page)).on === "body");
  await page.close();
}

// ── An account with nothing in it ───────────────────────────────────────────
async function emptyAccount(context, path) {
  const page = await newPage(context);
  await control(page, "empty");
  await open(page, path);
  const message = page.locator("main").getByText(/No (transactions|statements) yet\. Upload a PDF.* to get started/);
  const shown = await settled(message.waitFor());
  const menuEmpty = await page.locator("#main-menu").getByText("No statements yet").isVisible();
  check(`${path}: an empty account still looks empty, with no error`, shown && menuEmpty && !(await page.locator("main").getByRole("alert").count()) && !(await noticeOn(page).count()));
  await page.close();
}

// ── Info icons on Analytics ─────────────────────────────────────────────────
async function analytics(context) {
  const page = await newPage(context);
  await open(page, "/analytics");
  await page.getByText("Spending by Category").waitFor();
  await page.waitForTimeout(1000); // the cards slide in
  const hint = page.getByRole("tooltip");
  return {
    page,
    icon: page.getByRole("button", { name: "What is this?" }).nth(1),
    other: page.getByRole("button", { name: "What is this?" }).nth(2),
    // A hint that opens and closes at once must not pass, so let it settle.
    hints: async () => { await page.waitForTimeout(250); return hint.count(); },
  };
}

/** Scrolls by `distance` px with a real finger drag, which Playwright has no call for. */
async function swipeUp(page, distance) {
  const cdp = await page.context().newCDPSession(page);
  const at = (y) => [{ x: 60, y }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(500) });
  for (let moved = 20; moved <= distance; moved += 20) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(500 - moved) });
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(200); // hold still, or the page glides on and swallows the next tap
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function touchHints(state, focusOnTap) {
  const context = await browser.newContext({ storageState: state, viewport: PHONE, hasTouch: true, isMobile: true });
  // iPhones do not focus a tapped button. Chromium does, unless told not to.
  if (!focusOnTap) await context.addInitScript(() => document.addEventListener("mousedown", (e) => e.preventDefault(), true));
  const { page, icon, other, hints } = await analytics(context);
  const name = focusOnTap ? "Touch" : "Touch, where a tap does not focus";
  await icon.tap();
  check(`${name}: one tap opens a hint`, (await hints()) === 1);
  check(`${name}: the tap ${focusOnTap ? "focused" : "did not focus"} the icon, as this case needs`, (await icon.evaluate((el) => el === document.activeElement)) === focusOnTap);
  await icon.tap();
  check(`${name}: a second tap closes it`, (await hints()) === 0);
  await icon.tap();
  const reopened = await hints();
  await page.locator("main h1").tap();
  check(`${name}: a tap elsewhere closes it`, reopened === 1 && (await hints()) === 0);
  await icon.tap();
  await other.tap();
  check(`${name}: tapping another icon swaps the hints`, (await hints()) === 1 && (await page.getByRole("tooltip").innerText()).startsWith("Spending charged"));

  // The last hint opens under the chat button, and has to be scrolled clear.
  const last = page.getByRole("button", { name: "What is this?" }).last();
  // Just above the button, wherever the filters above have pushed it.
  await last.evaluate((el) => {
    const chat = document.querySelector('[aria-label="Open AI assistant"]').getBoundingClientRect();
    document.querySelector("main").scrollTop += el.getBoundingClientRect().bottom - (chat.top - 30);
  });
  const start = await page.locator("main").evaluate((el) => el.scrollTop);
  await last.tap();
  const covered = () =>
    page.evaluate(() => {
      const box = document.querySelector('[role="tooltip"]').getBoundingClientRect();
      const chat = document.querySelector('[aria-label="Open AI assistant"]').getBoundingClientRect();
      return box.bottom > chat.top && box.right > chat.left && box.top < chat.bottom;
    });
  const before = await covered();
  await swipeUp(page, 200);
  const stillOpen = (await hints()) === 1;
  const scrolled = (await page.locator("main").evaluate((el) => el.scrollTop)) - start;
  check(`${name}: scrolling keeps the hint open and moves it clear of the chat button`, before && stillOpen && scrolled > 50 && !(await covered()), `covered before ${before}, open ${stillOpen}, scrolled ${scrolled}px`);
  if (!stillOpen) await last.tap();
  await last.tap();
  const second = await hints();
  await last.tap();
  const third = await hints();
  await page.getByText("Monthly Overview").tap();
  check(`${name}: after scrolling, a second tap or a tap elsewhere closes it`, second === 0 && third === 1 && (await hints()) === 0, `${second} open after the second tap, ${third} after the third`);
  if (!focusOnTap) await pointerRetry(context, "a tap that does not focus it", (button) => button.tap());
  await context.close();
}

async function mouseAndKeyboardHints(context) {
  const { page, icon, hints } = await analytics(context);
  await icon.hover();
  check("Mouse: hovering shows a hint", (await hints()) === 1);
  await icon.click();
  check("Mouse: clicking does not hide it", (await hints()) === 1);
  await icon.click();
  check("Mouse: clicking again does not hide it", (await hints()) === 1);
  await page.mouse.move(400, 5);
  check("Mouse: moving away hides it", (await hints()) === 0);

  // Start from the control just before the icons.
  await page.locator("main select").focus();
  await page.keyboard.press("Tab");
  check("Keyboard: Tab shows a hint", (await hints()) === 1);
  await page.keyboard.press("Escape");
  check("Keyboard: Esc hides it", (await hints()) === 0);
  await page.keyboard.press("Enter");
  check("Keyboard: Enter shows it again", (await hints()) === 1);
  for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
  check("Keyboard: Tab moves the hint to the next icon", (await hints()) === 1);
  await page.keyboard.press("Tab"); // past the last icon
  check("Keyboard: Tab past the icons hides it", (await hints()) === 0);

  await icon.hover();
  await page.mouse.down();
  await page.mouse.move(400, 5);
  await page.mouse.up();
  await page.locator("main select").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab"); // the icon that was pressed is the second one
  const opened = (await hints()) === 1 && (await icon.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  check("After a mouse press dragged off the icon, one Enter closes its hint", opened && (await hints()) === 0, `opened ${opened}`);
  await page.close();
}

const context = await browser.newContext({ viewport: DESKTOP });
const main = await newPage(context);
try {
  await main.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await main.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });
  await main.getByText(/total transactions/i).first().waitFor();
  const state = await context.storageState();

  // Most of the time goes on the app's own retries, so these run together, but
  // not all at once: that many pages loading is too much for a busy computer.
  const oneByOne = async (path) => {
    await slowLoad(context, path);
    await emptyAccount(context, path);
    await failedRefresh(context, path);
  };
  const outcomes = await Promise.allSettled([
    ...PAGES.flatMap((path) => [failedLoad(context, path), oneByOne(path)]),
    touchHints(state, true).then(() => reconnect(context)),
    touchHints(state, false),
    tables(context).then(() => pressWhileRetrying(context)),
    failedRefreshAfterDelete(context),
    mouseAndKeyboardHints(context).then(() => pointerRetry(context, "mouse", (button) => button.click())),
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
