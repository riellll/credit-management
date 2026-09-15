// One-off local testing helper — NOT part of the app or an automated test suite.
//
// Opens Microsoft Edge through Playwright using a dedicated, persistent
// browser profile, so you can drive this app in a real browser.
//
// ---------------------------------------------------------------------------
// Getting past Google's "browser may not be secure" block
// ---------------------------------------------------------------------------
// Google refuses logins from automation-controlled browsers. That check keys
// off automation flags in the browser runtime, so there is no profile setting
// to copy that fixes it — and you don't need one. Skip Google entirely by
// reusing a session you already created by hand:
//
//   1. In your NORMAL Edge window (no automation, Google works fine there),
//      log into this app at http://localhost:3000/login as usual.
//   2. Open DevTools (F12) -> Application -> Cookies -> http://localhost:3000
//   3. Copy the full value of the `better-auth.session_token` cookie.
//   4. Paste it into a file named `.auth-session-cookie` at the repo root.
//
// This script picks that file up automatically and injects the cookie, so the
// browser opens already logged in and never touches Google's sign-in page.
//
// That cookie is signed by your own server, is scoped to localhost only, and
// expires like any other session — it is not your Google credentials. Still,
// `.auth-session-cookie` is gitignored; don't commit or share it.
//
// Usage:
//   node scripts/edge-google-session.mjs
//   node scripts/edge-google-session.mjs http://localhost:3001   (custom port)
//
// Close the browser window (or Ctrl+C this script) when you're done.

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PROFILE_DIR = path.join(ROOT, ".playwright-edge-profile");
const COOKIE_FILE = path.join(ROOT, ".auth-session-cookie");
// Accepts a full URL — its origin is used for the cookie, its path as the
// landing page, e.g. http://localhost:3000/billing
const TARGET = new URL(process.argv[2] || "http://localhost:3000");
const APP_URL = TARGET.origin;
const REQUESTED_PATH = TARGET.pathname !== "/" ? TARGET.pathname : null;

const context = await chromium.launchPersistentContext(PROFILE_DIR, {
  channel: "msedge",
  headless: false,
  viewport: null,
});

let landing = "/login";

if (fs.existsSync(COOKIE_FILE)) {
  const value = fs.readFileSync(COOKIE_FILE, "utf8").trim();
  if (value) {
    await context.addCookies([
      {
        name: "better-auth.session_token",
        value,
        url: APP_URL,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    landing = REQUESTED_PATH ?? "/";
    console.log("Injected saved session cookie — skipping the Google login.");
  }
} else {
  console.log(
    `No ${path.basename(COOKIE_FILE)} found. Google will block login in this automated window —`,
  );
  console.log("see the instructions at the top of this script to reuse a session instead.");
}

const page = context.pages()[0] ?? (await context.newPage());
await page.goto(`${APP_URL}${landing}`);

console.log(`Opened ${APP_URL}${landing}`);
console.log("Leave this running. Close the browser window or press Ctrl+C here when done.");

context.on("close", () => process.exit(0));

await new Promise(() => {});
