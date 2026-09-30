// Drives a real PDF upload through the browser, end to end, and checks the
// numbers the app produces against each statement's own printed totals.
//
// This is the one gap unit-level parser checks leave open: everything else is
// verified against reconstructed text, while this runs the actual binaries
// through pdf-parse, the API routes, and the upload modal.
//
// Requires a session cookie: run `node scripts/seed-test-session.mjs <email>`.
//
// Usage:
//   node scripts/verify-upload-flow.mjs
//   node scripts/verify-upload-flow.mjs --headed
//   node scripts/verify-upload-flow.mjs --shots <dir>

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
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const cookieFile = path.join(ROOT, ".auth-session-cookie");
if (!fs.existsSync(cookieFile)) {
  console.error("No .auth-session-cookie — run: node scripts/seed-test-session.mjs <email>");
  process.exit(1);
}
const cookie = fs.readFileSync(cookieFile, "utf8").trim();

const PDF_DIR = "C:/Users/Gabriel/OneDrive/เอกสาร/maya ccc";

const CASES = [
  {
    file: "MayaBlackCC.pdf",
    label: "Maya Black card — Feb 2026",
    expectType: "credit_card",
    expectRows: 11,
    expectTotal: 4703.51, // "Purchases 4,703.51 PHP" on page 1
    expectSkipped: 1,
  },
  {
    file: "MayaCreditCard_SoA_07a01bdc21bd430ab99bca31ca9ab2f8_2025AUG1111.pdf",
    label: "Maya Black card — Aug 2025",
    expectType: "credit_card",
    expectRows: 9,
    expectTotal: 7652.23, // "7,652.23 PHP" purchases line
    expectSkipped: 1,
  },
  {
    // Pairs with the July wallet statement: its BILL PAYMENT is the same
    // ₱19,496.23 the wallet shows as a Paid bill on 9 Jul. Also carries a
    // same-day purchase and refund at identical amounts (₱341.00), which the
    // sign rule has to tell apart.
    file: "27 july 2026 cc.pdf",
    label: "Maya Black card — Jul 2026",
    expectType: "credit_card",
    expectRows: 19,
    expectTotal: 8630.68, // "Purchases 8,630.68 PHP"
    expectSkipped: 2,
  },
  {
    // 6 pages, a foreign-currency charge, and a merchant refund — the hardest
    // of the four, and the one that caught the USD-amount bug.
    file: "27 August 2026.pdf",
    label: "Maya Black card — Aug 2026",
    expectType: "credit_card",
    expectRows: 16,
    expectTotal: 15860.58, // "Purchases 15,860.58 PHP"
    expectSkipped: 2, // BILL PAYMENT + the reversed TikTok order
  },
  {
    file: "MayaWallet_SoA_f88-54963e6a4a08_01-Jul-2026_31-Jul-2026.pdf",
    label: "Maya wallet — Jul 2026",
    expectType: "wallet",
    expectRows: 7,
    expectTotal: 23854.73, // "- Total outgoing PHP 23,854.73"
    expectSkipped: 2,
  },
];

const peso = (n) => `PHP ${n.toFixed(2)}`;
const checks = [];
const record = (name, pass, detail) => {
  checks.push({ name, pass, detail });
  console.log(`  ${pass ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

const browser = await chromium.launch({ channel: "msedge", headless: !headed });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 950 } });
await ctx.addCookies([
  { name: "better-auth.session_token", value: cookie, url: BASE, httpOnly: true, sameSite: "Lax" },
]);

const page = await ctx.newPage();
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(String(e)));

async function shot(name) {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

/** Opens the modal, picks the file, parses, and reads back what it shows. */
async function parseFile(filePath) {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /upload pdf/i }).first().click();

  // Scope everything to the modal — the sidebar's own "Upload PDF" button sits
  // behind the backdrop and otherwise wins the name match.
  const modal = page.locator('div.fixed.inset-0.z-50');
  await modal.getByText("Upload Bank Statement").waitFor();

  await modal.locator('input[type="file"]').setInputFiles(filePath);
  await modal.getByRole("button", { name: "Parse PDF" }).click();

  // The Spent From select only renders once parsing succeeds.
  await modal.locator("#statement-source").waitFor({ timeout: 60000 });

  const rowCount = Number(
    (await modal.getByText(/\d+ transactions? found/).first().innerText()).match(/\d+/)[0]
  );
  const detectedType = await modal.locator("#statement-source").inputValue();

  const skipPanel = modal.getByText(/\d+ rows? not counted as spending/);
  const skippedCount = (await skipPanel.count())
    ? Number((await skipPanel.first().innerText()).match(/\d+/)[0])
    : 0;

  // Sum the amounts shown in the preview list, pairing each title input with
  // the amount rendered beside it.
  const total = await modal.locator('input[id^="tx-title-"]').evaluateAll((inputs) =>
    inputs.reduce((sum, el) => {
      const row = el.closest("div")?.parentElement;
      const text = row?.querySelector("span")?.textContent ?? "";
      const n = Number(text.replace(/[^\d.]/g, ""));
      return sum + (Number.isFinite(n) ? n : 0);
    }, 0)
  );

  return { rowCount, detectedType, skippedCount, total };
}

async function save() {
  const modal = page.locator('div.fixed.inset-0.z-50');
  await modal.getByRole("button", { name: /^Save \d+ transaction/ }).click();
  const note = modal.getByText(/\d+ saved/);
  await note.first().waitFor({ timeout: 60000 });
  return note.first().innerText();
}

for (const c of CASES) {
  const filePath = path.join(PDF_DIR, c.file);
  console.log(`\n=== ${c.label} ===`);
  if (!fs.existsSync(filePath)) {
    record(`${c.label}: file present`, false, filePath);
    continue;
  }

  const parsed = await parseFile(filePath);
  await shot(`${c.file.slice(0, 20)}-parsed`);

  record(`${c.label}: detected type`, parsed.detectedType === c.expectType, `got ${parsed.detectedType}`);
  record(`${c.label}: row count`, parsed.rowCount === c.expectRows, `got ${parsed.rowCount}, expected ${c.expectRows}`);
  record(
    `${c.label}: total reconciles`,
    Math.abs(parsed.total - c.expectTotal) < 0.01,
    `got ${peso(parsed.total)}, statement says ${peso(c.expectTotal)}`
  );
  record(`${c.label}: skipped rows`, parsed.skippedCount === c.expectSkipped, `got ${parsed.skippedCount}, expected ${c.expectSkipped}`);

  // Rows already held from an earlier run come back as duplicates rather than
  // inserts, so assert on the total accounted for, not on inserts alone.
  const note = await save();
  const inserted = Number(note.match(/(\d+) saved/)?.[1] ?? -1);
  const duplicates = Number(note.match(/(\d+) already imported/)?.[1] ?? 0);
  record(
    `${c.label}: all rows accounted for`,
    inserted + duplicates === c.expectRows,
    `${note} (${inserted} + ${duplicates} vs ${c.expectRows})`
  );
  await shot(`${c.file.slice(0, 20)}-saved`);
}

// Re-import the card statement: every fingerprint repeats, so nothing new lands.
console.log(`\n=== Duplicate import guard ===`);
const dupPath = path.join(PDF_DIR, CASES[0].file);
await parseFile(dupPath);
const dupNote = await save();
record("re-upload saves nothing new", /0 saved/.test(dupNote), dupNote);
record("re-upload reports duplicates", /already imported/.test(dupNote), dupNote);
await shot("duplicate-import");

// Totals on the dashboard after both imports.
console.log(`\n=== Dashboard ===`);
await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
await page.waitForSelector("text=Total Spend");
const tiles = await page.locator("text=/Total Spend|On Credit Card|Transactions/").allInnerTexts();
console.log(`  tiles: ${tiles.join(" | ")}`);
await shot("dashboard");

await page.goto(`${BASE}/transactions`, { waitUntil: "networkidle" });
await shot("transactions");
await page.goto(`${BASE}/analytics`, { waitUntil: "networkidle" });
await shot("analytics");

record("no console errors", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));

await browser.close();

const failed = checks.filter((c) => !c.pass);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed.`);
if (failed.length) {
  console.log("Failed:");
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
  process.exit(1);
}
