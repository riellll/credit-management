// Local-only check for how much one AI message carries: the transactions in the
// assistant's prompt and the earlier conversation are limited in bytes, which
// hold for any script, and the prompt says what it leaves out and gives totals
// worked out from every transaction.
//
// It loads src/services/chat/prompt.ts and src/lib/chat-limits.ts directly,
// which needs Node 22.18 or later. No app, browser or AI is used, so the
// address every check is given is ignored.
//
//   node scripts/checks/chat-request-size.mjs

import { registerHooks } from "node:module";

const MAX_ROWS = 300;
const MAX_BYTES = 20_000;
const MAX_DESCRIPTION = 60;
const TODAY = "2026-06-30";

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
const bytes = (text) => Buffer.byteLength(text, "utf8");

// `@/` is the app's own alias for src/, which Node does not know.
const src = new URL("../../src/", import.meta.url);
registerHooks({
  resolve(name, context, next) {
    const found = next(name.startsWith("@/") ? new URL(`${name.slice(2)}.ts`, src).href : name, context);
    return found.url.startsWith(src.href) ? { ...found, format: "module-typescript" } : found;
  },
});
const { buildSystemPrompt } = await import(new URL("services/chat/prompt.ts", src).href);
const { trimHistory } = await import(new URL("lib/chat-limits.ts", src).href);

const LABELS = { credit_card: "Credit Card", bank: "Bank account", wallet: "Wallet", cash: "Cash" };
const TYPES = Object.keys(LABELS);
const ROW = /^(\d{4}-\d\d-\d\d) \| (.*) \| ₱(\d+\.\d\d) \| (Credit Card|Bank account|Wallet|Cash)$/;

const day = (n) => new Date(Date.UTC(2026, 5, 30) - n * 864e5).toISOString().slice(0, 10);
/** `count` rows, the newest first, `perDay` of them on each date on average. */
const make = (count, title, perDay = 3) =>
  Array.from({ length: count }, (_, i) => ({
    date: day(Math.floor(i / perDay)),
    title: title(i),
    amount: ((i * 7919) % 50_000) / 100 + 1,
    type: TYPES[i % 4],
  }));
const statement = (data, name = "Statement") => ({ transaction_name: name, type: "cash", data });

/** The Transaction Data section, and the rows in it. */
function read(statements) {
  const prompt = buildSystemPrompt(statements, TODAY);
  const data = prompt.split("## Transaction Data\n")[1].split("\n\n## Adding transactions")[0];
  const rows = data.split("\n").filter((line) => ROW.test(line));
  return { prompt, data, rows, listed: rows.map((line) => line.match(ROW)) };
}
const LEFT_OUT = /left out|Totals of All Transactions/i;

// ── The list is limited, newest first ───────────────────────────────────────
{
  const rows = make(2000, (i) => `Shop ${i}`);
  // Uploaded last, and so first in the list: the oldest rows.
  const oldestFirst = [rows.slice(1500), rows.slice(700, 1500), rows.slice(0, 700)].map((r) => statement(r.toReversed()));
  for (const [order, statements] of [["newest statement first", [statement(rows)]], ["newest rows in the oldest statement", oldestFirst]]) {
    const { listed } = read(statements);
    check(`${order}: ${MAX_ROWS} rows are listed`, listed.length === MAX_ROWS, `${listed.length}`);
    same(`${order}: the newest dates, in order`, listed.map((r) => r[1]), rows.slice(0, MAX_ROWS).map((r) => r.date));
  }
}

// ── The limit is in bytes, so it holds for any script ───────────────────────
const SCRIPTS = { "Latin letters": "abcdefghi ", "Chinese characters": "购物中心超市餐厅咖啡", emoji: "😀🍜" };
for (const [script, text] of Object.entries(SCRIPTS)) {
  // An "x" at the start of every other row puts the cut in the middle of an emoji.
  const { rows, listed, prompt } = read([statement(make(2000, (i) => ("x".repeat(i % 2) + text.repeat(100)).slice(0, 200)))]);
  const totals = prompt.match(/## Totals of All Transactions[^]*?(?=## Adding)/)?.[0] ?? "";
  const size = bytes(rows.join("\n")) + bytes(totals);
  check(`${script}: the rows and the totals take ${MAX_BYTES} bytes at most`, size <= MAX_BYTES, `${size}`);
  check(`${script}: and use most of them`, size > MAX_BYTES * 0.95, `${rows.length} rows, ${size} bytes`);
  check(`${script}: descriptions are ${MAX_DESCRIPTION} characters at most`, listed.length > 0 && listed.every((r) => r[2].length <= MAX_DESCRIPTION));
  check(`${script}: no emoji is cut in half`, prompt.isWellFormed());
}

// ── One row stays one line ──────────────────────────────────────────────────
{
  const title = `Line one\nline two\r\nthree\u2028four\u2029five\u0000six\u0085seven\tend ${"z".repeat(100)}`;
  const { data, listed } = read([statement([{ date: TODAY, title, amount: 5, type: "cash" }])]);
  same("Line breaks and control characters become a space", listed.map((r) => r[2]), ["Line one line two three four five six seven end " + "z".repeat(12)]);
  check("and none is left", !/[\r\u2028\u2029\u0000\u0085\t]/.test(data));
}

// ── What is left out, and the totals of everything ──────────────────────────
{
  const names = Array.from({ length: 25 }, (_, i) => `Shop ${i}`);
  // Capitals differ, and one shop starts with another's whole name.
  const title = (i) => (i % 26 === 25 ? "Shop 3 Express" : i % 3 ? names[i % 26] : names[i % 26].toUpperCase());

  /** Totals by key, worked out in whole centavos. */
  const totals = (rows, keyOf) => {
    const sums = new Map();
    for (const r of rows) {
      const [cents, count] = sums.get(keyOf(r)) ?? [0, 0];
      sums.set(keyOf(r), [cents + Math.round(r.amount * 100), count + 1]);
    }
    return [...sums].map(([key, [cents, count]]) => ({ key, cents, text: `₱${(cents / 100).toFixed(2)} (${count} transaction${count === 1 ? "" : "s"})` }));
  };
  const lines = (list) => list.map((t) => `- ${t.key}: ${t.text}`);

  for (const [label, perDay, months] of [["24 months", 2.74, 24], ["25 months", 2.7, 25]]) {
    const rows = make(2000, title, perDay);
    const { data } = read([statement(rows.slice(1000)), statement(rows.slice(0, 1000))]);
    const got = (data.split("## Totals of All Transactions")[1] ?? "").split("\n").filter((line) => line.startsWith("- "));

    check(`${label}: the prompt gives the number listed and the total`, /\b300 of 2000\b/.test(data) && /\b1700\b.*left out/.test(data), brief(data.slice(0, 900)));

    const byMonth = totals(rows, (r) => r.date.slice(0, 7)).sort((a, b) => (a.key < b.key ? 1 : -1));
    check(`${label}: the test data covers them`, byMonth.length === months, `${byMonth.length}`);
    const wantMonths = lines(byMonth.slice(0, 24));
    if (months > 24) {
      const from = byMonth[23].key;
      wantMonths.push(...lines(totals(rows.filter((r) => r.date.slice(0, 7) < from), () => "Earlier months")));
    }
    same(`${label}: month totals count all 2000${months > 24 ? ", the earlier ones on one line" : ""}`, got.slice(0, wantMonths.length), wantMonths);

    const byName = totals(rows, (r) => r.title.toLowerCase()).sort((a, b) => b.cents - a.cents);
    same(`${label}: so do the 15 descriptions with the most spending`, got.slice(wantMonths.length).map((l) => l.toLowerCase()), lines(byName.slice(0, 15)));
  }

  // The cut falls in the middle of a day here: two of its three rows are listed.
  const midDay = read([statement(make(500, (i) => `Shop ${i}`).slice(1))]);
  const oldest = midDay.listed.at(-1)?.[1];
  check("The note names the oldest day listed, and says it may be incomplete", new RegExp(`back to\\s+${oldest}\\.[^]*rows of ${oldest} may be incomplete`).test(midDay.data), oldest);

  const short = read([statement(make(301, (i) => `Shop ${i}`))]);
  check("One row too many is enough to say so", /\b300 of 301\b/.test(short.data) && LEFT_OUT.test(short.data));
}

// ── Ordinary accounts lose nothing ──────────────────────────────────────────
{
  const empty = read([]);
  check("With no transactions, the prompt says so and nothing more", empty.data.endsWith("\n\nNo transactions available yet.") && !LEFT_OUT.test(empty.prompt));
  for (const count of [106, MAX_ROWS]) {
    const rows = make(count, (i) => `Shop ${i}`);
    // The older rows were uploaded last, and stay first.
    const statements = [statement(rows.slice(50)), statement(rows.slice(0, 50))];
    const { data, prompt } = read(statements);
    const want = statements.flatMap((s) => s.data).map((r) => `${r.date} | ${r.title} | ₱${r.amount.toFixed(2)} | ${LABELS[r.type]}`).join("\n");
    same(`${count} short rows are all listed, grouped by statement, with nothing added`, data, empty.data.replace("No transactions available yet.", want));
    check(`${count} short rows: no "left out" text and no extra totals`, !LEFT_OUT.test(prompt));
  }
}

// ── The earlier conversation ────────────────────────────────────────────────
for (const [script, text] of Object.entries(SCRIPTS)) {
  const turn = (i, length) => ({ role: i % 2 ? "user" : "assistant", content: `${i} ${text.repeat(length)}`.slice(0, length) });
  // Ends with the message being sent, as long as one can be.
  const turns = [...Array.from({ length: 19 }, (_, i) => turn(i, 1500)), turn(19, 4000)];
  const kept = trimHistory(turns);
  const size = kept.reduce((n, t) => n + bytes(t.content), 0);
  check(`${script}: the conversation takes ${MAX_BYTES} bytes at most`, size <= MAX_BYTES, `${size}`);
  same(`${script}: the newest turns are kept`, kept, turns.slice(-kept.length));
  check(`${script}: starting with the user`, kept[0].role === "user");
  // The turn dropped to start with the user could have fitted, so two are counted.
  const older = turns.slice(-kept.length - 2, -kept.length);
  check(`${script}: and no more would fit`, size + older.reduce((n, t) => n + bytes(t.content), 0) > MAX_BYTES);
}
{
  const long = { role: "user", content: "购".repeat(4000) };
  same("A 4,000-character message in Chinese is always sent", trimHistory([long]), [long]);
  const huge = { role: "user", content: [{ type: "text", text: "购".repeat(9000) }] };
  same("Text in blocks counts too, and the last message is kept whatever its size", trimHistory([long, { role: "assistant", content: "Hi" }, huge]), [huge]);
  const small = Array.from({ length: 19 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "Hi" }));
  same("A short conversation is sent whole", trimHistory(small), small);
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
