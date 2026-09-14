// Local smoke test — walks every authenticated page in a real browser and
// reports console errors, page crashes, and failed network requests.
//
// Requires a session cookie: run `node scripts/seed-test-session.mjs <email>` first.
// Uses a throwaway browser context (not the persistent profile), so it can run
// while scripts/edge-google-session.mjs has a window open.
//
// Usage:
//   node scripts/smoke-test.mjs
//   node scripts/smoke-test.mjs --headed
//   node scripts/smoke-test.mjs --shots <dir>

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BASE = process.env.APP_URL || "http://localhost:3000";

const headed = process.argv.includes("--headed");
const shotsIdx = process.argv.indexOf("--shots");
const SHOTS = shotsIdx !== -1 ? process.argv[shotsIdx + 1] : null;

const cookieFile = path.join(ROOT, ".auth-session-cookie");
if (!fs.existsSync(cookieFile)) {
  console.error("No .auth-session-cookie — run: node scripts/seed-test-session.mjs <email>");
  process.exit(1);
}
const cookie = fs.readFileSync(cookieFile, "utf8").trim();

const ROUTES = [
  { path: "/", name: "Dashboard" },
  { path: "/transactions", name: "Transactions" },
  { path: "/analytics", name: "Analytics" },
  { path: "/reports", name: "Reports" },
  { path: "/billing", name: "Billing" },
];

const browser = await chromium.launch({ channel: "msedge", headless: !headed });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
await ctx.addCookies([
  {
    name: "better-auth.session_token",
    value: cookie,
    url: BASE,
    httpOnly: true,
    sameSite: "Lax",
  },
]);

const results = [];

for (const route of ROUTES) {
  const page = await ctx.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
  page.on("requestfailed", (r) => failedRequests.push(`${r.method()} ${r.url().slice(0, 120)}`));
  page.on("response", (r) => {
    if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url().slice(0, 120)}`);
  });

  let finalUrl = "";
  let heading = "";
  let error = null;

  try {
    await page.goto(`${BASE}${route.path}`, { waitUntil: "networkidle", timeout: 30000 });
    finalUrl = page.url();
    heading = (await page.locator("h1, h2").first().innerText().catch(() => "")).slice(0, 80);
    if (SHOTS) {
      const file = route.path === "/" ? "dashboard" : route.path.replace(/\//g, "");
      await page.screenshot({ path: path.join(SHOTS, `${file}.png`), fullPage: true });
    }
  } catch (e) {
    error = String(e).split("\n")[0].slice(0, 160);
    finalUrl = page.url();
  }

  const redirected = !finalUrl.endsWith(route.path) && !(route.path === "/" && new URL(finalUrl).pathname === "/");

  results.push({
    name: route.name,
    path: route.path,
    heading,
    redirected: redirected ? finalUrl : null,
    consoleErrors,
    pageErrors,
    failedRequests,
    error,
  });

  await page.close();
}

await browser.close();

let problems = 0;
for (const r of results) {
  const issues = r.consoleErrors.length + r.pageErrors.length + r.failedRequests.length + (r.error ? 1 : 0);
  problems += issues;
  console.log(`\n${issues === 0 ? "PASS" : "ISSUES"}  ${r.name}  (${r.path})`);
  if (r.heading) console.log(`  heading: ${r.heading}`);
  if (r.redirected) console.log(`  REDIRECTED -> ${r.redirected}`);
  if (r.error) console.log(`  NAV ERROR: ${r.error}`);
  for (const e of r.pageErrors) console.log(`  PAGE ERROR: ${e}`);
  for (const e of r.consoleErrors) console.log(`  CONSOLE: ${e}`);
  for (const e of [...new Set(r.failedRequests)]) console.log(`  REQUEST: ${e}`);
}

console.log(`\n${problems === 0 ? "All routes clean." : `${problems} issue(s) across ${results.length} routes.`}`);
