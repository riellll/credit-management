// Local-only check for the slide-in menu below 1024px, and for every signed-in
// page fitting a phone. Runs in a throwaway demo account, so it needs no seeded
// session, and deletes the account by pressing "Exit demo" at the end.
//
//   node scripts/checks/mobile-menu.mjs [baseUrl] [--headed]

import { chromium } from "playwright";

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const headed = process.argv.includes("--headed");
const PAGES = ["/", "/transactions", "/analytics", "/reports", "/billing"];
const PHONE = { width: 375, height: 812 };

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch(headed ? { channel: "msedge", headless: false, slowMo: 250 } : {});
const page = await (await browser.newContext({ acceptDownloads: true, viewport: PHONE })).newPage();
page.setDefaultTimeout(20_000);
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

const menu = page.locator("#main-menu");
const openButton = page.getByRole("button", { name: "Open menu" });
const closeButton = page.getByRole("button", { name: "Close menu" });
const link = (name) => menu.getByRole("link", { name, exact: true });
const tool = (name) => menu.getByRole("button", { name, exact: true });

const settled = (promise) => promise.then(() => true, () => false);
const hidden = () => settled(menu.waitFor({ state: "hidden", timeout: 3000 }));
const buttonFocused = () =>
  settled(page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Open menu", null, { timeout: 3000 }));

async function openMenu() {
  await openButton.click();
  await closeButton.waitFor();
  // Let the slide finish, so clicks land where the menu ends up.
  await page.waitForFunction(() => document.getElementById("main-menu").getBoundingClientRect().left === 0);
}

async function visit(path) {
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  await page.locator("main h1").waitFor();
  // The pages show these only once their data has arrived.
  const loaded = {
    "/": page.locator("main table"),
    "/transactions": page.locator("main table"),
    "/analytics": page.getByText("Spending by Category"),
    "/reports": page.locator('main [title="Delete statement"]'),
    "/billing": page.getByText("Current plan"),
  }[path];
  await loaded.first().waitFor();
  await page.getByText("DEMO", { exact: true }).first().waitFor();
}

/** Tabs `times` times and says where focus went: the menu, the page, or neither. */
async function tabThrough(times) {
  const seen = new Set();
  for (let i = 0; i < times; i++) {
    await page.keyboard.press("Tab");
    seen.add(
      await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return "none";
        if (el.closest("#main-menu")) return "menu";
        // Next.js and TanStack Query add their own buttons in development.
        if (el.closest("nextjs-portal, .tsqd-parent-container")) return "none";
        return "page";
      })
    );
  }
  return seen;
}

/** Scrolls to the end, and says how far the last content sits above the chat button. */
const roomAboveChat = () =>
  page.evaluate(() => {
    const main = document.querySelector("main");
    main.scrollTo(0, main.scrollHeight);
    const last = main.firstElementChild.lastElementChild.getBoundingClientRect();
    const chat = document.querySelector('[aria-label="Open AI assistant"]').getBoundingClientRect();
    return Math.round(chat.top - last.bottom);
  });

/** Sideways overflow of the page, and any control or card that is cut off. */
const layout = () =>
  page.evaluate(() => {
    const main = document.querySelector("main");
    const edge = main.getBoundingClientRect();
    const cut = [...main.querySelectorAll("button, select, input, a, .rounded-xl")].filter((el) => {
      if (el.closest(".overflow-x-auto")) return false; // wide tables scroll in their own box
      const box = el.getBoundingClientRect();
      if (!box.width) return false;
      const card = el.parentElement.closest(".rounded-xl")?.getBoundingClientRect() ?? edge;
      const right = Math.min(edge.right, card.right);
      const left = Math.max(edge.left, card.left);
      return box.right > right + 1 || box.left < left - 1;
    });
    return {
      width: main.clientWidth,
      scroll: main.scrollWidth,
      cut: cut.map((el) => (el.getAttribute("title") || el.textContent || el.tagName).trim().slice(0, 30)),
    };
  });

try {
  await page.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await page.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });
  await page.getByText(/total transactions/i).first().waitFor();

  for (const path of PAGES) {
    await page.setViewportSize(PHONE);
    await visit(path);
    const phone = await layout();
    check(`${path} at 375px: the page gets the full width`, phone.width === 375, `main is ${phone.width}px`);
    check(`${path} at 375px: the menu is hidden behind a button`, (await menu.isHidden()) && (await openButton.isVisible()));
    check(`${path} at 375px: nothing sticks out`, phone.scroll <= phone.width && !phone.cut.length, JSON.stringify(phone));
    const room = await roomAboveChat();
    check(`${path} at 375px: the end of the page clears the chat button`, room >= 0, `${-room}px is covered`);

    await page.setViewportSize({ width: 768, height: 1024 });
    const tablet = await layout();
    check(`${path} at 768px: nothing sticks out`, tablet.width === 768 && tablet.scroll <= tablet.width && !tablet.cut.length, JSON.stringify(tablet));

    for (const width of [1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const box = await menu.boundingBox();
      check(
        `${path} at ${width}px: the menu always shows, with no menu button`,
        (await menu.isVisible()) && box.x === 0 && box.width === 220 && (await openButton.isHidden()) && (await closeButton.isHidden()),
        JSON.stringify(box)
      );
      const space = await roomAboveChat();
      check(`${path} at ${width}px: the end of the page clears the chat button`, space >= 0, `${-space}px is covered`);
    }
  }

  // ── Opening, navigating, closing ─────────────────────────────────────────
  await page.setViewportSize(PHONE);
  await visit("/");
  check("The menu button says the menu is closed", (await openButton.getAttribute("aria-expanded")) === "false");
  const closedTabs = await tabThrough(12);
  check("Closed: Tab reaches the page and never the hidden menu", closedTabs.has("page") && !closedTabs.has("menu"), [...closedTabs].join());

  await openButton.focus();
  await page.keyboard.press("Enter");
  await closeButton.waitFor();
  check("Opening moves focus into the menu", await settled(page.waitForFunction(() => document.activeElement?.closest("#main-menu"), null, { timeout: 3000 })));
  // The button is inert while the menu is open, so read the attribute directly.
  check("The menu button says the menu is open", (await page.locator('[aria-label="Open menu"]').getAttribute("aria-expanded")) === "true");
  const openTabs = await tabThrough(30);
  check("Open: Tab stays in the menu", openTabs.has("menu") && !openTabs.has("page"), [...openTabs].join());

  await page.keyboard.press("Escape");
  check("Esc closes the menu", await hidden());
  check("Esc gives focus back to the menu button", await buttonFocused());

  await openMenu();
  await closeButton.click();
  check("The close button closes the menu", await hidden());
  check("The close button gives focus back to the menu button", await buttonFocused());

  await openMenu();
  await page.mouse.click(330, 500);
  check("Tapping the dimmed page closes the menu", await hidden());
  check("Tapping the dimmed page gives focus back to the menu button", await buttonFocused());

  await openMenu();
  await link("Transactions").click();
  await page.waitForURL(/\/transactions$/);
  check("Choosing Transactions opens it and closes the menu", await hidden());
  await openMenu();
  await link("Transactions").click();
  check("Choosing the page already open closes the menu", (await hidden()) && new URL(page.url()).pathname === "/transactions");

  // Covered by the chat button, this would open the chat instead.
  await page.locator("main").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.locator("main button").last().click({ timeout: 3000 }).catch(() => {});
  check("The last button on Transactions goes to the next page", await settled(page.getByText(/Showing 26/).waitFor({ timeout: 3000 })));

  await openMenu();
  await link("Reports").click();
  await page.waitForURL(/\/reports$/);
  await hidden();
  await openMenu();
  await page.goBack();
  await page.waitForURL(/\/transactions$/);
  check("The browser's Back button closes the menu", await hidden());

  // ── Tools ────────────────────────────────────────────────────────────────
  for (const [name, heading] of [["Upload PDF / CSV", "Upload Bank Statement"], ["Add Manually", "Add Transactions Manually"]]) {
    await openMenu();
    await tool(name).click();
    const title = page.getByText(heading, { exact: true });
    await title.waitFor();
    const closed = await hidden();
    const onTop = await title.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return hit === el;
    });
    check(`${name}: the menu closes and the window stays open on top`, closed && onTop && (await title.isVisible()));
    await page.mouse.click(3, 3); // the window's own backdrop
    await title.waitFor({ state: "hidden" });
  }

  await openMenu();
  const [download] = await Promise.all([page.waitForEvent("download"), tool("Export Data").click()]);
  check("Export Data downloads the CSV and closes the menu", download.suggestedFilename().endsWith(".csv") && (await hidden()));

  // ── Widening the window with the menu open ───────────────────────────────
  await openMenu();
  await page.setViewportSize({ width: 1280, height: 800 });
  check("Widening with the menu open leaves the page usable", await settled(page.waitForFunction(() => !document.querySelector("[inert]"), null, { timeout: 3000 })));
  const search = page.getByPlaceholder("Search transactions...");
  await search.click({ timeout: 3000 }).catch(() => {}); // fails if anything still covers it
  check("Widened: the page can be clicked, and the normal menu shows", (await search.evaluate((el) => el === document.activeElement)) && (await menu.boundingBox()).x === 0);
  await page.setViewportSize(PHONE);
  check("Narrowing again does not reopen the menu", await hidden());

  // ── Short screen, last because it ends the demo account ──────────────────
  await page.setViewportSize({ width: 375, height: 560 });
  await openMenu();
  const exit = tool("Exit demo");
  await exit.scrollIntoViewIfNeeded();
  const box = await exit.boundingBox();
  check("At 375x560, Exit demo can be scrolled to", box.y >= 0 && box.y + box.height <= 560, JSON.stringify(box));
  await exit.click();
  check("At 375x560, Exit demo works", await settled(page.waitForURL(/\/login/)));

  check("No errors on the page", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  check("The check ran to the end", false, String(e.message ?? e).split("\n")[0]);
} finally {
  // Does nothing if Exit demo already ran.
  await page.evaluate(() => fetch("/api/demo/exit", { method: "POST" })).catch(() => {});
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
