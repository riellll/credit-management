// Local-only check for statement names: the server refuses one that is too long
// or not text, the upload window cannot produce one, and the assistant's prompt
// lists a limited number of them. Runs in a throwaway demo account, so it needs
// no seeded session, and deletes it at the end.
//
// The prompt is built by loading src/services/chat/prompt.ts directly, which
// needs Node 22.18 or later. No AI is called.
//
//   node scripts/checks/statement-names.mjs [baseUrl] [--shots <folder>]

import { registerHooks } from "node:module";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const BASE = args.find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const MAX = 200;

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 300 ? `${text.slice(0, 300)}… (${text.length} characters)` : text;
};
const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)}, expected ${brief(want)}`);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(20_000); // generous, as the other checks may be running too
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

const statements = () =>
  page.evaluate(async () => (await (await fetch("/api/transactions", { cache: "no-store" })).json()).transactions);
/** The names of the statements holding a row on this date, sorted. */
const namesOn = async (date) =>
  (await statements()).filter((s) => s.data.some((t) => t.date === date)).map((s) => s.transaction_name).sort();

/** Saves one row. Leaves the name out of the request when `name` is undefined. */
const post = (date, name) =>
  page.evaluate(async ({ date, name }) => {
    const r = await fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactions: [{ date, title: "Taho", amount: 25 }], transaction_name: name, statement_type: "cash" }),
    });
    const json = await r.json();
    return { status: r.status, error: json.error ?? "", message: json.message ?? "" };
  }, { date, name });

// ── The server ──────────────────────────────────────────────────────────────
/** Returns the message for a long name, so the window is tested with the real one. */
async function server() {
  const before = await statements();
  let refusal = "";
  for (const length of [MAX + 1, 300_000]) {
    const r = await post("2024-01-01", "x".repeat(length));
    check(`A name of ${length} characters is refused, naming the limit`, r.status === 400 && r.error.includes(String(MAX)), brief(r));
    refusal = r.error;
  }
  for (const name of [5, 0, true, false, { a: 1 }, ["a"], []]) {
    const r = await post("2024-01-02", name);
    check(`The name ${JSON.stringify(name)} is refused as not text`, r.status === 400 && /text/.test(r.error), brief(r));
  }
  check("Nothing was saved by any of these", JSON.stringify(await statements()) === JSON.stringify(before));

  const full = "y".repeat(MAX);
  same(`A name of ${MAX} characters is accepted`, (await post("2024-01-03", full)).status, 201);
  same("and saved in full", await namesOn("2024-01-03"), [full]);

  const missing = { "no name": undefined, null: null, '""': "", '"   "': "   " };
  let day = 10;
  for (const [label, name] of Object.entries(missing)) {
    const date = `2024-01-${day++}`;
    const r = await post(date, name);
    const saved = await namesOn(date);
    check(`With ${label}, the row is saved under the default name`, r.status === 201 && saved.length === 1 && /^Statement_\d{4}-\d\d-\d\d$/.test(saved[0]), brief({ ...r, saved }));
  }
  return refusal;
}

// ── The upload window ───────────────────────────────────────────────────────
const modal = page.locator("div.fixed.inset-0.z-50");
const nameBox = modal.locator("#statement-name");
const saveButton = modal.getByRole("button", { name: /^Save \d+ transaction/ });

async function readCsv(fileName, text) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /upload pdf \/ csv/i }).click();
  await modal.locator('input[type="file"]').setInputFiles({ name: fileName, mimeType: "text/csv", buffer: Buffer.from(text) });
  await modal.getByRole("button", { name: "Read CSV" }).click();
  await nameBox.waitFor();
}
/** What the window says after Save: the note, or the error. */
async function save() {
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/transactions") && r.request().method() === "POST");
  await saveButton.click();
  await answered;
  return modal.getByText(/^\d+ saved/).innerText({ timeout: 5_000 }).then((t) => t.trim(), () => "not saved");
}
const shot = async (name) => shots && (await page.screenshot({ path: `${shots}/${name}.png` }));

async function uploadWindow(refusal) {
  await readCsv(`${"b".repeat(230)}.csv`, "Date,Description,Amount\n2024-02-01,Taho,25\n");
  same(`A file name of 230 characters is cut to ${MAX} in the box`, await nameBox.inputValue(), "b".repeat(MAX));
  await nameBox.press("End");
  await nameBox.pressSequentially("more");
  same("Typing adds no more", await nameBox.inputValue(), "b".repeat(MAX));
  await shot("long-file-name");
  same("and Save works", await save(), "1 saved");
  same("with the name from the box", await namesOn("2024-02-01"), ["b".repeat(MAX)]);

  // An emoji takes two characters. Cut in half, it would be saved as "�".
  await readCsv(`${"b".repeat(MAX - 1)}😀 lunch.csv`, "Date,Description,Amount\n2024-02-02,Taho,25\n");
  same("An emoji at the limit is left out whole", await nameBox.inputValue(), "b".repeat(MAX - 1));

  // One file, two sources: saved as two statements, each named after its source.
  await readCsv(`${"c".repeat(MAX)}.csv`, "Date,Description,Amount,Spent From\n2024-02-03,Taho,25,Cash\n2024-02-03,Load,99,Wallet\n");
  same("A split file starts with a name at the limit", (await nameBox.inputValue()).length, MAX);
  same("Both of its parts are saved", await save(), "2 saved");
  const names = await namesOn("2024-02-03");
  same("each under a name that ends in its source", names.map((n) => n.match(/c — (Cash|Wallet)$/)?.[1]).sort(), ["Cash", "Wallet"]);
  check(`and is ${MAX} characters or fewer`, names.length === 2 && names.every((n) => n.length <= MAX), brief(names.map((n) => n.length)));

  await readCsv("refused.csv", "Date,Description,Amount\n2024-02-04,Taho,25\n2024-02-04,Load,99\n");
  await page.route("**/api/transactions", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 400, json: { error: refusal } }) : route.continue());
  await save();
  check("A refused save shows the server's message", !!refusal && (await modal.getByText(refusal, { exact: true }).isVisible()), refusal);
  await shot("refused");
  same("and keeps the rows", await modal.locator('input[id^="tx-amount-"]').evaluateAll((els) => els.map((el) => Number(el.value))), [25, 99]);
  await page.unroute("**/api/transactions");
  same("so that saving again works", await save(), "2 saved");
}

// ── The assistant's prompt ──────────────────────────────────────────────────
async function prompt() {
  // `@/` is the app's own alias for src/, which Node does not know.
  const src = new URL("../../src/", import.meta.url);
  registerHooks({
    resolve(name, context, next) {
      const found = next(name.startsWith("@/") ? new URL(`${name.slice(2)}.ts`, src).href : name, context);
      return found.url.startsWith(src.href) ? { ...found, format: "module-typescript" } : found;
    },
  });
  const { buildSystemPrompt } = await import(new URL("services/chat/prompt.ts", src).href);
  const listed = (statements) =>
    buildSystemPrompt(statements, "2024-03-01").split("## Uploaded Statements\n")[1].split("\n\n## Transaction Data")[0];
  const make = (count, name) =>
    Array.from({ length: count }, (_, i) => ({
      transaction_name: name(i + 1),
      type: "cash",
      data: [{ date: "2024-03-01", title: "Taho", amount: 2 }],
    }));

  const many = make(300, (n) => `Name ${n}\nline two\r\nline three\u2028${"z".repeat(5000)}`);
  const list = listed(many);
  const lines = list.split(/[\r\n\u2028\u2029]/);
  const entries = lines.slice(0, -1);
  same("Prompt: 300 statements are listed as 50 lines and a last one", lines.length, 51);
  check("Prompt: newest first", entries.every((line, i) => line.startsWith(`- Name ${i + 1} line two line three z`)), brief(entries));
  check("Prompt: each name is at most 80 characters", entries.every((line) => line.match(/^- (.*) \(cash, 1 transactions\)$/)?.[1].length === 80), brief(entries[0]));
  check("Prompt: the last line counts the other 250", /\b250 older\b.*not listed/.test(lines.at(-1)), brief(lines.at(-1)));
  check("Prompt: the list is under 8,000 characters", list.length < 8000, `${list.length}`);
  const whole = buildSystemPrompt(many, "2024-03-01");
  check("Prompt: the totals still count all 300", ["Total statements uploaded: 300", "Total transactions: 300", "Total spend: ₱600.00"].every((t) => whole.includes(t)));

  same("Prompt: an emoji at the limit is left out whole", listed(make(1, () => `${"e".repeat(79)}😀`)), `- ${"e".repeat(79)} (cash, 1 transactions)`);
  same("Prompt: short names are listed as they are", listed(make(3, (n) => `Maya  ${n} — Cash`)), [1, 2, 3].map((n) => `- Maya  ${n} — Cash (cash, 1 transactions)`).join("\n"));
  same("Prompt: 50 statements need no last line", listed(make(50, (n) => `S${n}`)).split("\n").length, 50);
}

try {
  await page.goto(`${BASE}/demo`, { waitUntil: "domcontentloaded" });
  await page.waitForURL((u) => u.pathname === "/", { timeout: 60_000 });
  await page.getByText(/total transactions/i).first().waitFor();
  const part = (name, run) => run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
  const refusal = await part("The server", server);
  await part("The upload window", () => uploadWindow(refusal || "Refused"));
  await part("The prompt", prompt);
  same("No page errors", pageErrors, []);
} catch (e) {
  check("Ran to the end", false, String(e?.message ?? e).split("\n")[0]);
} finally {
  const removed = await page.evaluate(async () => (await fetch("/api/demo/exit", { method: "POST" })).ok).catch(() => false);
  check("The demo account is deleted", removed);
  await browser.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
