// Local-only check that a request from an account that was just deleted is refused,
// and costs nothing: a chat message whose account ended before the message arrived,
// and every lookup of a plan or a limit for an id without a user. And that a demo
// account that still exists keeps its plan, its AI, and its way out.
//
// It makes demo accounts of its own, so it needs no seeded session, and deletes them.
// The lookups are called directly, which needs Node 22.18 or later. Those, and what
// is counted, need the development database in .env.local. That part is skipped
// without one, and never uses production. It only touches accounts made here.
//
//   node scripts/checks/deleted-account.mjs [baseUrl]

import fs from "node:fs";
import http from "node:http";
import { registerHooks } from "node:module";
import { MongoClient, ObjectId } from "mongodb";

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const GONE = "This account no longer exists. Please sign in again.";

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => (JSON.stringify(value) ?? "undefined").slice(0, 400);
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)}, expected ${brief(want)}`);

// ── The app ─────────────────────────────────────────────────────────────────
/** Starts a request, but holds back most of its body. Returns what sends the rest, for the answer. */
function heldBack(path, { method = "GET", cookie = "", data } = {}) {
  const body = data === undefined ? "" : JSON.stringify(data);
  const headers = { origin: BASE, cookie };
  if (body) Object.assign(headers, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  const request = http.request(BASE + path, { method, headers, agent: false });
  const answer = new Promise((resolve, reject) => {
    request.on("error", reject);
    request.on("response", async (response) => {
      let text = "";
      for await (const part of response.setEncoding("utf8")) text += part;
      let json = text;
      try { json = JSON.parse(text); } catch { /* not JSON, so shown as it is */ }
      resolve({ status: response.statusCode, body: json, cookies: response.headers["set-cookie"] ?? [] });
    });
  });
  if (body) request.write(body.slice(0, 1));
  return () => { request.end(body.slice(1)); return answer; };
}
const send = (path, options) => heldBack(path, options)();

const open = new Set();
async function demoAccount() {
  const { status, body, cookies } = await send("/api/auth/sign-in/anonymous", { method: "POST", data: {} });
  if (status !== 200) throw new Error(`no demo account: ${status}`);
  const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
  const end = async () => {
    const { status, body } = await send("/api/demo/exit", { method: "POST", cookie });
    if (status === 200) open.delete(end);
    return [status, body];
  };
  open.add(end);
  return { id: body.user.id, cookie, end, get: (path) => send(path, { cookie }), post: (path) => send(path, { method: "POST", cookie }) };
}

// ── The database ────────────────────────────────────────────────────────────
const envFile = new URL("../../.env.local", import.meta.url);
const env = { MONGODB_DB_NAME: "credit-management" };
for (const line of fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8").split(/\r?\n/) : []) {
  const m = line.match(/^\s*(MONGODB_\w+|DEMO_AI_PROVIDER)\s*=\s*(.+)$/);
  if (m) env[m[1]] = m[2].trim();
}
const usable = Boolean(env.MONGODB_URI) && /^http:\/\/localhost(:\d+)?$/.test(BASE) && !/prod/i.test(env.MONGODB_DB_NAME);

const client = usable ? await new MongoClient(env.MONGODB_URI).connect() : null;
const usage = client?.db(env.MONGODB_DB_NAME).collection("chatusages");
const users = client?.db(env.MONGODB_DB_NAME).collection("user");

// ── Requests without an account ─────────────────────────────────────────────
/** The app's own functions that look up an account, and a way to cut their connection. */
async function lookups() {
  const { default: ts } = await import("typescript");
  const src = new URL("../../src/", import.meta.url);
  // `@/` is the app's own alias for src/, which Node does not know. Node can only
  // leave types out, and this code also has TypeScript that must be translated.
  registerHooks({
    resolve: (name, context, next) => next(name.startsWith("@/") ? new URL(`${name.slice(2)}.ts`, src).href : name, context),
    load(url, context, next) {
      if (!url.startsWith(src.href)) return next(url, context);
      const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 };
      const source = ts.transpileModule(fs.readFileSync(new URL(url), "utf8"), { compilerOptions }).outputText;
      return { format: "module", source, shortCircuit: true };
    },
  });
  Object.assign(process.env, { MONGODB_URI: env.MONGODB_URI, MONGODB_DB_NAME: env.MONGODB_DB_NAME });
  const service = (name) => import(new URL(`services/${name}.service.ts`, src).href);
  const [payment, demo, counters] = [await service("payment"), await service("demo"), await service("usage")];
  const { default: mongoose } = await import("mongoose");
  return {
    functions: {
      getUserPlan: payment.getUserPlan,
      getBillingStatus: payment.getBillingStatus,
      isDemoUser: demo.isDemoUser,
      consumeChatQuota: counters.consumeChatQuota,
      consumeUploadQuota: counters.consumeUploadQuota,
      transactionLimitFor: counters.transactionLimitFor,
    },
    disconnect: () => mongoose.disconnect(),
  };
}

const REFUSED = `401 ${GONE}`;
/** What each function does with this id: the status and message it throws, or that it answered. */
const outcomes = (functions, id) =>
  Promise.all(Object.entries(functions).map(async ([name, run]) => {
    try {
      await run(id);
      return `${name}: answered`;
    } catch (error) {
      return `${name}: ${error.status ?? "no status"} ${error.message}`;
    }
  }));

/** A message whose session was checked before the account ended, and whose body came after. */
async function messageAfterTheEnd() {
  const { id, cookie, end, get } = await demoAccount();
  // The first request to a route also compiles it. Done before the wait below, so
  // that those 3 seconds only have to cover the session check.
  await get("/api/chat");
  const finish = heldBack("/api/chat", { method: "POST", cookie, data: { messages: [{ role: "user", content: "Hi" }] } });
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const ended = await end();
  const { status, body } = await finish();
  return { id, ended, answer: [status, body] };
}

async function withoutAccount() {
  const direct = usable ? await lookups() : null;
  const today = `day:${new Date().toISOString().slice(0, 10)}`;
  // The time of the last change too, as a failed message is given back.
  const shared = async () => (await usage.find({ user_id: { $in: ["__free_global__", "__demo_global__"] }, period: today }).sort({ user_id: 1 }).toArray())
    .map(({ user_id, count, updatedAt }) => [user_id, count, updatedAt]);
  const ids = [];
  let chat, unused, malformed, before, after;
  try {
    // Another check can send a demo message at the same time, which changes the
    // count that demo accounts share. So a change only counts if it happens each time.
    for (let attempt = 1; attempt <= 3; attempt++) {
      before = usable ? await shared() : null;
      const [noUser, noId] = [new ObjectId().toHexString(), `no-such-user-${new ObjectId()}`];
      ids.push(noUser, noId);
      [chat, unused, malformed] = await Promise.all([
        messageAfterTheEnd().then((result) => { ids.push(result.id); return result; }),
        direct && outcomes(direct.functions, noUser),
        direct && outcomes(direct.functions, noId),
      ]);
      after = usable ? await shared() : null;
      if (JSON.stringify(after) === JSON.stringify(before)) break;
    }

    same("The demo account ends while its message is on the way", chat.ended, [200, { ok: true }]);
    same("and the message is refused", chat.answer, [401, { error: GONE }]);
    if (!usable) {
      console.log("SKIP  What is counted, and the lookups by themselves: no development database in .env.local");
      return;
    }
    const wrong = (results) => results.filter((line) => !line.endsWith(`: ${REFUSED}`));
    same("Every lookup refuses an id that no user has", wrong(unused), []);
    same("and one that is not an id", wrong(malformed), []);
    same("None of these leaves a count behind", (await usage.find({ user_id: { $in: ids } }).toArray()).map((row) => row.period), []);
    same("or changes what all free accounts and all demo accounts share", after, before);

    await direct.disconnect();
    const cut = await outcomes(direct.functions, new ObjectId().toHexString());
    check("Without the database, no lookup says that the account is gone", cut.every((line) => / no status /.test(line) && !line.includes(GONE)), brief(cut));
  } finally {
    await usage?.deleteMany({ user_id: { $in: ids } });
    await direct?.disconnect();
  }
}

// ── A demo account that still exists ────────────────────────────────────────
async function existingAccount() {
  const { id, get, post, end } = await demoAccount();
  const provider = env.DEMO_AI_PROVIDER?.toLowerCase() === "gemini" ? "gemini" : "claude";
  const look = async () => {
    const [billing, chat, checkout] = await Promise.all([get("/api/billing/status"), get("/api/chat"), post("/api/checkout")]);
    return [billing.status, billing.body.plan, chat.status, chat.body.provider, checkout.status];
  };
  const want = [200, "demo", 200, provider, 403];
  same("A demo account has the demo plan and its AI, and no checkout", await look(), want);
  if (usable) {
    await users.updateOne({ _id: new ObjectId(id), isDemo: true }, { $set: { demoExpiresAt: new Date(Date.now() - 60_000) } });
    same("and still after its time is over", await look(), want);
  } else {
    console.log("SKIP  and still after its time is over: no development database in .env.local");
  }
  same("It can be ended", await end(), [200, { ok: true }]);
  same("and is then signed out", (await get("/api/billing/status")).status, 401);
  if (usable) same("and deleted", await users.countDocuments({ _id: new ObjectId(id) }), 0);
}

try {
  const part = (name, run) => run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
  await Promise.all([part("Without an account", withoutAccount), part("Existing account", existingAccount)]);
} finally {
  await Promise.all([...open].map((end) => end().catch(() => {})));
  same("No demo account is left", open.size, 0);
  await client?.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
