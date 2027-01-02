// Local-only check that the sign-in routes do not store whatever they are sent:
// an account's name and image cannot be changed through the sign-in library, a
// request over 8 KB is refused before the library sees it, and signing in and
// out still works.
//
// It makes demo accounts of its own, so it needs no seeded session, and deletes
// them. What is stored can only be seen in the development database in .env.local.
// Those parts are skipped without one, and never use production.
//
//   node scripts/checks/auth-request-limits.mjs [baseUrl]

import fs from "node:fs";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { MongoClient, ObjectId } from "mongodb";

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const LIMIT = 8192;
const LONG = 300_000;
const TOO_LARGE = [413, "This request is too large."];
// In everything sent here that could be stored, so that only those rows are looked at.
const MARKER = `check-${randomUUID()}`;

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => (JSON.stringify(value) ?? "undefined").slice(0, 300);
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)}, expected ${brief(want)}`);

// ── The app ─────────────────────────────────────────────────────────────────
/**
 * Sends a request and returns the answer. `chunked` leaves out Content-Length, and
 * `unfinished` never says that the body is complete, so only an app that does not
 * wait for the rest can answer.
 */
async function send(path, options) {
  const answer = await sendAgainAfterReset(path, options);
  // Next.js sends an address that ends in a slash on to the one without it.
  return answer.status === 308 ? sendAgainAfterReset(new URL(answer.location, BASE).pathname, options) : answer;
}
/** A reset says nothing about the answer, so the request is sent once more. A second reset is an error. */
const sendAgainAfterReset = (path, options) =>
  sendOnce(path, options).catch((error) => {
    if (error.code !== "ECONNRESET") throw error;
    return sendOnce(path, options);
  });
function sendOnce(path, { method = "POST", cookie = "", body = "{}", chunked = false, unfinished = false } = {}) {
  // Without keep-alive, the app closes the connection right after an answer. When it
  // has not read the whole request, that is a reset, which can overtake the answer.
  const headers = { origin: BASE, cookie, connection: "keep-alive" };
  if (method === "POST") headers["content-type"] = "application/json";
  if (method === "POST" && !chunked) headers["content-length"] = Buffer.byteLength(body);
  return new Promise((resolve, reject) => {
    const request = http.request(BASE + path, { method, headers, agent: false });
    const timer = setTimeout(() => done(resolve, { status: "no answer" }), 15_000);
    const done = (settle, value) => { clearTimeout(timer); settle(value); request.destroy(); };
    const fail = (error) => done(reject, error);
    request.on("error", fail);
    request.on("response", async (response) => {
      response.on("error", fail);
      const { statusCode: status, headers } = response;
      // Not read to the end, as the connection can close before that.
      if (status === 308) return done(resolve, { status, location: headers.location });
      try {
        let text = "";
        for await (const part of response.setEncoding("utf8")) text += part;
        let json = text;
        try { json = JSON.parse(text); } catch { /* not JSON, so shown as it is */ }
        done(resolve, { status, body: json, cookies: headers["set-cookie"] ?? [] });
      } catch (error) {
        fail(error);
      }
    });
    if (method !== "POST") return request.end();
    const bytes = Buffer.from(body);
    for (let i = 0; i < bytes.length; i += 4096) request.write(bytes.subarray(i, i + 4096));
    if (!unfinished) request.end();
  });
}

const cookieFrom = (cookies) => cookies.map((c) => c.split(";")[0]).join("; ");
const sessionOf = async (cookie) => (await send("/api/auth/get-session", { method: "GET", cookie })).body;

const open = new Map();
async function demoAccount() {
  const { status, body, cookies } = await send("/api/auth/sign-in/anonymous");
  if (status !== 200) throw new Error(`no demo account: ${status}`);
  const account = { id: body.user.id, cookie: cookieFrom(cookies) };
  open.set(account.id, account.cookie);
  return account;
}

// ── The database ────────────────────────────────────────────────────────────
const envFile = new URL("../../.env.local", import.meta.url);
const env = { MONGODB_DB_NAME: "credit-management" };
for (const line of fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8").split(/\r?\n/) : []) {
  const m = line.match(/^\s*(MONGODB_\w+)\s*=\s*(.+)$/);
  if (m) env[m[1]] = m[2].trim();
}
const usable = Boolean(env.MONGODB_URI) && /^http:\/\/localhost(:\d+)?$/.test(BASE) && !/prod/i.test(env.MONGODB_DB_NAME);

const client = usable ? await new MongoClient(env.MONGODB_URI).connect() : null;
const collection = (name) => client.db(env.MONGODB_DB_NAME).collection(name);
const skip = (what) => console.log(`SKIP  ${what}: no development database in .env.local`);

const stored = () => collection("verification").find({ value: { $regex: MARKER } }).toArray();

// ── The name and image of an account ────────────────────────────────────────
async function profile() {
  const { id, cookie } = await demoAccount();
  const record = async () => (usable ? collection("user").findOne({ _id: new ObjectId(id) }) : (await sessionOf(cookie)).user);
  const before = await record();

  for (const path of ["/api/auth/update-user", "/api/auth/update-user/"]) {
    for (const length of [20, LONG]) {
      const body = JSON.stringify({ name: "n".repeat(length), image: "i".repeat(length) });
      const answers = [await send(path, { cookie, body }), await send(path, { cookie, body, chunked: true })];
      same(`${path} does not exist, for ${length} characters`, answers.map((a) => a.status), [404, 404]);
    }
  }
  same("The account is unchanged", await record(), before);

  const valid = { displayName: "Name", company: "Company", phone: "0917", acceptedTerms: true };
  for (const [field, length] of [["displayName", 81], ["company", 121], ["phone", 41]]) {
    const body = JSON.stringify({ ...valid, [field]: "x".repeat(length) });
    same(`Onboarding refuses ${length} characters as ${field}`, (await send("/api/onboarding", { cookie, body })).status, 400);
  }
  same("and the account is unchanged", await record(), before);
}

// ── The size of a request ───────────────────────────────────────────────────
const signIn = (extra) => JSON.stringify({ provider: "google", callbackURL: "/", ...extra });
/** A sign-in request of exactly this many bytes, filled with this character. */
function signInOf(bytes, fill) {
  const body = (pad) => signIn({ additionalData: { marker: MARKER, pad } });
  const room = bytes - Buffer.byteLength(body(""));
  const count = Math.floor(room / Buffer.byteLength(fill));
  const pad = fill.repeat(count) + "x".repeat(room - count * Buffer.byteLength(fill));
  return { pad, body: body(pad) };
}

async function size() {
  const long = "x".repeat(LONG);
  const requests = {
    additionalData: signIn({ additionalData: { marker: MARKER, pad: long } }),
    callbackURL: signIn({ callbackURL: `/${MARKER}${long}` }),
    errorCallbackURL: signIn({ errorCallbackURL: `/${MARKER}${long}` }),
    newUserCallbackURL: signIn({ newUserCallbackURL: `/${MARKER}${long}` }),
  };
  for (const [field, body] of Object.entries(requests)) {
    const { status, body: answer } = await send("/api/auth/sign-in/social", { body });
    same(`${LONG} characters in ${field} are refused`, [status, answer?.message], TOO_LARGE);
  }
  const body = requests.additionalData;
  for (const [name, options] of [
    ["Without a declared size, they are refused", { body, chunked: true }],
    ["and before the rest of the body arrives", { body, chunked: true, unfinished: true }],
    ["and as soon as it is one byte over", { body: signInOf(LIMIT + 1, "x").body, chunked: true, unfinished: true }],
    ["On another route they are refused too", { body, path: "/api/auth/sign-out" }],
  ]) {
    const { status, body: answer } = await send(options.path ?? "/api/auth/sign-in/social", options);
    same(name, [status, answer?.message], TOO_LARGE);
  }
  if (usable) same("None of these is stored", (await stored()).length, 0);
  else skip("None of these is stored");

  for (const [name, fill] of [["of one byte", "x"], ["of three bytes", "₱"]]) {
    for (const chunked of [false, true]) {
      const how = `with characters ${name}, ${chunked ? "sent in chunks" : "sent at once"}`;
      const over = signInOf(LIMIT + 1, fill).body;
      same(`${LIMIT + 1} bytes are refused, ${how}`, (await send("/api/auth/sign-in/social", { body: over, chunked })).status, 413);
      const { body, pad } = signInOf(LIMIT, fill);
      same(`${LIMIT} bytes are accepted, ${how}`, (await send("/api/auth/sign-in/social", { body, chunked })).status, 200);
      if (!usable) continue;
      const rows = await stored();
      same("and arrive complete", rows.filter((row) => JSON.parse(row.value).pad === pad).length, 1);
      await collection("verification").deleteMany({ _id: { $in: rows.map((row) => row._id) } });
    }
  }
}

// ── Signing in and out ──────────────────────────────────────────────────────
async function signingIn() {
  // What the login page sends.
  const { status, body, cookies } = await send("/api/auth/sign-in/social", { body: signIn() });
  const url = URL.canParse(body?.url) ? new URL(body.url) : null;
  same("Google sign-in starts", [status, url?.origin], [200, "https://accounts.google.com"]);
  check("and sets the state cookie", cookies.some((c) => /^(__Secure-)?better-auth\.state=./.test(c)));
  const state = url?.searchParams.get("state");
  if (usable && state) await collection("verification").deleteMany({ identifier: { $regex: state.replace(/\W/g, "\\$&") } });

  // Signing out leaves the demo account behind, and only the database can delete it at the end.
  if (!usable) return skip("Signing out ends the session");
  const { id, cookie } = await demoAccount();
  same("A demo account is signed in", (await sessionOf(cookie))?.user?.id, id);
  same("Signing out is accepted", (await send("/api/auth/sign-out", { cookie })).status, 200);
  same("and ends the session", await sessionOf(cookie), null);
}

try {
  const part = (name, run) => run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
  await Promise.all([part("Name and image", profile), part("Size", size), part("Signing in", signingIn)]);
} finally {
  for (const [id, cookie] of open) {
    const ended = await send("/api/demo/exit", { cookie }).catch(() => null);
    if (ended?.status === 200) open.delete(id);
    if (ended?.status === 200 || !usable) continue;
    await collection("session").deleteMany({ userId: new ObjectId(id) });
    await collection("transactions").deleteMany({ user_id: id });
    const { deletedCount } = await collection("user").deleteOne({ _id: new ObjectId(id), isDemo: true });
    if (deletedCount) open.delete(id);
  }
  same("No demo account is left", open.size, 0);
  if (usable) await collection("verification").deleteMany({ value: { $regex: MARKER } });
  await client?.close();
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
