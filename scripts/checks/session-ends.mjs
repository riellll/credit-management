// Local-only check of what a request gets when nobody is signed in any more: every
// route that needs a session says so, and the pages open as they do for a visitor.
// Most of all when the session ends while the sign-in library is renewing it, which
// the library reports as an error. And that a real failure is still a failure.
//
// That moment is not left to chance. The session is deleted in a database
// transaction that stays open: requests still find the session, but renewing it has
// to wait. Then the transaction is saved, and the renewal finds nothing.
//
// It makes one demo account, so it needs no seeded session, and deletes it.
// Everything except the signed-out answers needs the development database in
// .env.local. That part is skipped without one, and never uses production.
//
//   node scripts/checks/session-ends.mjs [baseUrl]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient, ObjectId } from "mongodb";

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const SIGNED_OUT = { error: "Your session has ended. Please sign in again." };
const DAY = 24 * 60 * 60 * 1000;
/** How often each route is asked while the session ends, and how many tries that may take. */
const ROUNDS = 2;
const TRIES = 4;

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => (JSON.stringify(value) ?? "undefined").slice(0, 1500);
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)}, expected ${brief(want)}`);

// ── The app ─────────────────────────────────────────────────────────────────
async function send([method, url, data], cookie = "") {
  const headers = { origin: BASE, cookie };
  if (data && !(data instanceof FormData)) {
    headers["content-type"] = "application/json";
    data = JSON.stringify(data);
  }
  const response = await fetch(BASE + url, { method, headers, body: data, redirect: "manual" });
  let body = await response.text();
  try { body = JSON.parse(body); } catch { /* a page */ }
  return { status: response.status, location: response.headers.get("location"), body, cookies: response.headers.getSetCookie() };
}

const row = (amount) => ({ date: "2026-01-05", title: "Session check", description: "Session check", amount, type: "cash" });
const pdf = new FormData();
pdf.append("file", new Blob(["not a statement"], { type: "application/pdf" }), "check.pdf");

const SAVE = ["POST", "/api/transactions", { transactions: [row(11)], transaction_name: "Session check", statement_type: "cash" }];
const removal = (statement_id) => ["DELETE", "/api/transactions", { type: "statement", statement_id }];
const READS = [["GET", "/api/transactions"], ["GET", "/api/user/status"], ["GET", "/api/billing/status"], ["GET", "/api/chat"]];
// The id belongs to nobody, in case the request is ever let through.
const ADMIN = [["GET", "/api/user/list"], ["DELETE", `/api/user/delete/${new ObjectId()}`]];
/** Every route that needs a session, each with a request that would change something if it were accepted. */
const routes = (statementId = "none") => [
  ...READS,
  SAVE,
  removal(statementId),
  ["POST", "/api/transactions/manual", { transactions: [row(12)] }],
  ["POST", "/api/onboarding", { displayName: "Session check", acceptedTerms: true }],
  ["POST", "/api/chat", { messages: [{ role: "user", content: "Hi" }] }],
  ["POST", "/api/upload", pdf],
  ["POST", "/api/checkout"],
  ["POST", "/api/demo/exit"],
  ...ADMIN,
];
const PAGES = [["GET", "/login"], ["GET", "/demo"], ["GET", "/analytics"]];

/** What each request answered where that is not what was expected. */
const wrong = (requests, answers, expected) => answers.flatMap((answer, i) => {
  const { status, location, body } = answer;
  if (expected(answer)) return [];
  return [`${requests[i].slice(0, 2).join(" ")}: ${status} ${location ?? (typeof body === "string" ? "" : JSON.stringify(body).slice(0, 80))}`];
});
const all = async (requests, cookie) => Promise.all(requests.map((request) => send(request, cookie)));
// A page that has already started to answer puts a redirect, or an error, in its text.
const goesToLogin = ({ location, body }) => location === "/login" || String(body).includes("NEXT_REDIRECT;replace;/login;");
const isFailure = (answer) => !goesToLogin(answer) && (answer.status === 500 || /:E\{\\"digest\\"/.test(answer.body));
const isSignedOut = ({ status, body }) => status === 401 && JSON.stringify(body) === JSON.stringify(SIGNED_OUT);

/** Only authz.ts may ask the library who is signed in, or the next route misses what it handles. */
function askedElsewhere() {
  const src = fileURLToPath(new URL("../../src", import.meta.url));
  return fs.readdirSync(src, { recursive: true })
    .filter((file) => /\.tsx?$/.test(file) && fs.readFileSync(path.join(src, file), "utf8").includes("api.getSession("))
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file !== "lib/authz.ts");
}

// ── The database ────────────────────────────────────────────────────────────
const envFile = new URL("../../.env.local", import.meta.url);
const env = { MONGODB_DB_NAME: "credit-management" };
for (const line of fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8").split(/\r?\n/) : []) {
  const m = line.match(/^\s*(MONGODB_\w+)\s*=\s*(.+)$/);
  if (m) env[m[1]] = m[2].trim();
}
const usable = Boolean(env.MONGODB_URI) && /^http:\/\/localhost(:\d+)?$/.test(BASE) && !/prod/i.test(env.MONGODB_DB_NAME);

async function withDatabase() {
  const client = await new MongoClient(env.MONGODB_URI).connect();
  const db = client.db(env.MONGODB_DB_NAME);
  const sessions = db.collection("session");

  const signIn = await send(["POST", "/api/auth/sign-in/anonymous", {}]);
  if (signIn.status !== 200) throw new Error(`no demo account: ${signIn.status}`);
  const cookie = signIn.cookies.map((c) => c.split(";")[0]).join("; ");
  const userId = signIn.body.user.id;
  const mine = { userId: new ObjectId(userId) };
  const original = await sessions.findOne(mine);

  const stored = async () => ({
    user: await db.collection("user").findOne({ _id: mine.userId }),
    transactions: await db.collection("transactions").find({ user_id: userId }).sort({ _id: 1 }).toArray(),
    counters: await db.collection("chatusages").find({ user_id: userId }).sort({ _id: 1 }).toArray(),
    payments: await db.collection("payments").countDocuments({ user_id: userId }),
  });
  // A session lasts 7 days from its last renewal, and is renewed once a day.
  const makeOld = () => sessions.updateOne(mine, { $set: { expiresAt: new Date(Date.now() + 5 * DAY) } });

  try {
    // ── Signed in. This also compiles every page before the timed part below. ──
    const renewed = [];
    for (const request of READS) {
      await makeOld();
      const { status } = await send(request, cookie);
      const { expiresAt } = await sessions.findOne(mine);
      renewed.push([status, expiresAt - Date.now() > 6.9 * DAY]);
    }
    same("Signed in with an old session: every read works, and renews the session", renewed, READS.map(() => [200, true]));
    await makeOld();
    const saved = await send(SAVE, cookie);
    same("and so does a save", [saved.status, saved.body?.transaction?.inserted], [201, 1]);
    const { statement_id } = await db.collection("transactions").findOne({ user_id: userId, statement_name: "Session check" }) ?? {};
    same("and a delete", (await send(removal(statement_id), cookie)).body, { success: true, deleted: 1 });
    same("Signed in, but not an admin: still 403", (await all(ADMIN, cookie)).map((a) => [a.status, a.body]), ADMIN.map(() => [403, { error: "Forbidden" }]));
    same("Login and the demo go to the dashboard, and Analytics opens",
      (await all(PAGES, cookie)).map((a) => [a.status, a.location]), [[307, "/"], [307, "/"], [200, null]]);

    // ── A failure. Without its end date, the library fails to read the session. ──
    await sessions.updateOne(mine, { $unset: { expiresAt: "" } });
    const everything = [...routes(), ...PAGES];
    same("The library fails: every route and page answers 500, not signed out",
      wrong(everything, await all(everything, cookie), isFailure), []);
    await sessions.updateOne(mine, { $set: { expiresAt: original.expiresAt } });

    // ── The session ends while it is renewed ──
    await send(SAVE, cookie);
    const target = await db.collection("transactions").findOne({ user_id: userId, statement_name: "Session check" });
    const before = await stored();
    const held = routes(target?.statement_id);
    const asked = [];
    const answers = [];
    let early = 0;
    let rounds = 0;
    for (let i = 0; i < TRIES && rounds < ROUNDS; i++) {
      const old = { ...original, expiresAt: new Date(Date.now() + 5 * DAY) };
      await sessions.replaceOne({ _id: original._id }, old, { upsert: true });
      // The library's own route is asked last, so the others were waiting before it.
      // It answers 401 in this moment, and 200 to somebody who is simply signed out.
      const requests = [...held, ...PAGES, ["GET", "/api/auth/get-session"]];
      const transaction = client.startSession();
      try {
        transaction.startTransaction();
        await sessions.deleteOne(mine, { session: transaction });
        let ended = false;
        const waiting = requests.map((request) => send(request, cookie).finally(() => { if (!ended) early++; }));
        await new Promise((resolve) => setTimeout(resolve, 5000));
        ended = true;
        await transaction.commitTransaction();
        const round = await Promise.all(waiting);
        if (round.pop().status === 401) rounds++;
        asked.push(...requests.slice(0, -1));
        answers.push(...round);
      } finally {
        await transaction.endSession();
      }
    }
    const part = (requests, expected) => {
      const picked = asked.map((_, i) => i).filter((i) => requests.includes(asked[i][1]));
      return [...new Set(wrong(picked.map((i) => asked[i]), picked.map((i) => answers[i]), expected))];
    };
    same("The session ends while it is renewed: every request was waiting for that", early, 0);
    same("and the library itself reports it", rounds, ROUNDS);
    same("Every route says that the session has ended", part(held.map((request) => request[1]), isSignedOut), []);
    same("Login and the demo open", part(["/login", "/demo"], ({ status }) => status === 200), []);
    same("and Analytics goes to login", part(["/analytics"], goesToLogin), []);
    same("Nothing was saved, deleted or counted", await stored(), before);
  } finally {
    // Ending the demo needs its session, which this check has deleted or changed.
    await sessions.replaceOne({ _id: original._id }, original, { upsert: true });
    same("The demo account is deleted", (await send(["POST", "/api/demo/exit"], cookie)).body, { ok: true });
    await client.close();
  }
}

try {
  same("Only src/lib/authz.ts asks the library who is signed in", askedElsewhere(), []);
  const requests = routes();
  same("Signed out: every route says that the session has ended", wrong(requests, await all(requests), isSignedOut), []);
  if (usable) await withDatabase();
  else console.log("SKIP  A session that ends while it is renewed: no development database in .env.local");
} catch (error) {
  check("It ran to the end", false, String(error?.message ?? error).split("\n")[0]);
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
