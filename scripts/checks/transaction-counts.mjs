// Local-only check that every count of transactions reads "1 transaction" for
// one and "transactions" for none and for several. Runs in a throwaway demo
// account and deletes it at the end.
//
//   node scripts/checks/transaction-counts.mjs [baseUrl]

import { chromium } from "playwright";

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const URL_API = `${BASE}/api/transactions`;

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { origin: BASE } });
context.setDefaultTimeout(30_000); // generous, as the other checks may be running too

/** Replaces everything in the account with one statement of `n` transactions. */
async function fill(n) {
  const { transactions } = await (await context.request.get(URL_API)).json();
  for (const s of transactions) await context.request.delete(URL_API, { data: { type: "statement", statement_id: s.id } });
  if (!n) return;
  const rows = Array.from({ length: n }, (_, i) => ({ date: `2026-01-0${i + 1}`, title: "Groceries", amount: 100 + i }));
  const response = await context.request.post(URL_API, { data: { transaction_name: "Check", statement_type: "cash", transactions: rows } });
  if (!response.ok()) throw new Error(`could not add rows: ${response.status()}`);
}

/** Every count of transactions on a page, once `expected` of them are there. */
async function counts(path, expected) {
  const page = await context.newPage();
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  const texts = page.locator("main").getByText(/\d+ (total )?transactions?\b/);
  await texts.first().waitFor();
  // The first statement on Reports opens by itself and shows its count again.
  await texts.nth(expected - 1).waitFor();
  const found = (await texts.allInnerTexts()).map((t) => t.match(/\d+ (total )?transactions?\b/)[0]);
  await page.close();
  return found;
}

try {
  const signIn = await context.request.post(`${BASE}/api/auth/sign-in/anonymous`, { data: {} });
  if (!signIn.ok()) throw new Error(`no demo account: ${signIn.status()}`);

  for (const n of [1, 3, 0]) {
    await fill(n);
    const [one, total] = n === 1 ? ["1 transaction", "1 total transaction"] : [`${n} transactions`, `${n} total transactions`];
    const want = {
      "/transactions": [total],
      "/reports": n ? [total, one, one] : [total],
      "/analytics": [one, one],
      ...(n && { "/": [total] }), // an empty dashboard invites an upload instead
    };
    await Promise.all(Object.entries(want).map(async ([path, expected]) => {
      const got = await counts(path, expected.length);
      check(`${path} with ${n}: ${expected.join(", ")}`, String(got) === String(expected), `got ${got.join(", ")}`);
    }));
  }
} catch (e) {
  check("The check ran to the end", false, String(e?.message ?? e).split("\n")[0]);
} finally {
  await context.request.post(`${BASE}/api/demo/exit`).catch(() => {});
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
