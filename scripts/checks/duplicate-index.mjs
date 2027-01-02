// Local-only check of the duplicate protection. In the running app, saving the
// same rows again is skipped, and /api/health says that the unique indexes are
// there. And scripts/rebuild-fingerprints.mjs repairs a database that lost the
// protection: nothing is deleted, importing the same statements again adds
// nothing, and it stops before writing where it cannot be sure.
//
// The repair runs on a throwaway database, which this makes and drops. That needs
// a server where the user may make one: CHECK_MONGODB_URI, such as a MongoDB on
// this computer, or else the one in .env.local. Without, those lines are skipped.
//
//   node scripts/checks/duplicate-index.mjs [baseUrl]

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BSON, MongoClient } from "mongodb";
import mongoose from "mongoose";
import { request } from "playwright";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts/rebuild-fingerprints.mjs");
const HEALTH = "--health";
const OFTEN = "--often";

// The app's own code, without a build: "@/" is src, and types are taken out.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/server") return next("next/server.js", context);
    const local = specifier.startsWith("@/") ? pathToFileURL(path.join(ROOT, "src", specifier.slice(2))).href : specifier;
    const own = local !== specifier || (specifier.startsWith(".") && context.parentURL?.endsWith(".ts"));
    return next(own && !/\.(ts|mjs)$/.test(local) ? `${local}.ts` : local, context);
  },
  load(url, context, next) {
    if (!url.startsWith("file:") || !url.endsWith(".ts")) return next(url, context);
    const { outputText: source } = ts.transpileModule(fs.readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { format: "module", source, shortCircuit: true };
  },
});

// Started by this check itself, as the route connects to one database for good.
if (process.argv[2] === HEALTH) {
  console.error = () => {}; // what it logs is for the server
  const { GET } = await import("@/app/api/health/route");
  if (process.argv[3] === OFTEN) {
    const { Collection } = mongoose.mongo;
    const { indexes } = Collection.prototype;
    let asked = 0;
    Collection.prototype.indexes = function (...args) { asked++; return indexes.apply(this, args); };
    const together = async () => [...(await Promise.all([1, 2, 3, 4, 5].map(async () => (await GET()).status))), asked];
    const seen = [await together()]; // started with an index missing
    const transactions = mongoose.connection.collection("transactions");
    await transactions.createIndex({ user_id: 1, fingerprint: 1 }, { unique: true });
    seen.push(await together());
    await transactions.dropIndex("user_id_1_fingerprint_1");
    seen.push(await together());
    const { now } = Date;
    Date.now = () => now() + 61_000;
    seen.push(await together());
    process.stdout.write(JSON.stringify(seen));
    process.exit(0);
  }
  const answer = await GET();
  process.stdout.write(JSON.stringify([answer.status, await answer.text(), answer.headers.get("cache-control")]));
  process.exit(0);
}

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => (JSON.stringify(value) ?? "undefined").slice(0, 400);
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)}, expected ${brief(want)}`);

const DB = `spendwise-check-${randomBytes(5).toString("hex")}`;
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), "spendwise-check-"));
const HEALTHY = [200, '{"ok":true}', "public, max-age=0, s-maxage=60"];
const UNHEALTHY = [503, '{"ok":false}', "no-store"];
const INDEXES = {
  transactions: { user_id: 1, fingerprint: 1 },
  chatusages: { user_id: 1, period: 1 },
  payments: { checkout_session_id: 1 },
  cardpayments: { user_id: 1, date: 1, amount: 1, occurrence: 1 },
};

// ── Starting the script ─────────────────────────────────────────────────────
const outputs = [];

/** Runs a file with Node, and returns its exit code and everything it printed. */
function run(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}

/** `home` is where it saves its files, `hook` a file to load before it. */
async function repair(args, { uri, home = TEMP, hook } = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.MONGODB_URI;
  if (uri) env.MONGODB_URI = uri;
  const result = await run([...(hook ? ["--import", pathToFileURL(hook).href] : []), SCRIPT, ...args], env);
  outputs.push(result.out);
  return result;
}

const health = async (uri, name = DB, ...how) => {
  const { out } = await run([fileURLToPath(import.meta.url), HEALTH, ...how], { ...process.env, MONGODB_URI: uri, MONGODB_DB_NAME: name });
  try { return JSON.parse(out); } catch { return out; }
};

// ── The running app ─────────────────────────────────────────────────────────
async function runningApp() {
  const app = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE }, timeout: 60_000 });
  const signIn = await app.post("/api/auth/sign-in/anonymous", { data: {} });
  if (!signIn.ok()) throw new Error(`no demo account: ${signIn.status()}`);
  try {
    const counts = async (url, data) => {
      const body = await (await app.post(url, { data, maxRetries: 2 })).json();
      const { inserted, duplicates } = body.transaction ?? body.transactions?.[0] ?? {};
      return [inserted, duplicates];
    };
    const row = { date: "2024-02-01", title: "Taho", amount: 20 };
    const file = { transactions: [row, row], transaction_name: "Check", statement_type: "wallet" };
    same("In the app, two equal rows are saved", await counts("/api/transactions", file), [2, 0]);
    same("and both are skipped the second time", await counts("/api/transactions", file), [0, 2]);

    // A model makes its index when the app first uses it, which on a new database is now.
    await app.get("/api/billing/status");
    const ask = async () => {
      const answer = await app.get("/api/health");
      return [answer.status(), await answer.text()];
    };
    let answer = await ask();
    for (let n = 0; n < 15 && answer[0] !== 200; n++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      answer = await ask();
    }
    same("/api/health says that the unique indexes are there", answer, HEALTHY.slice(0, 2));
  } finally {
    await app.post("/api/demo/exit");
    await app.dispose();
  }
}

/** A unique index that is added to a model later must be on the list too. */
async function listMatchesModels() {
  const { UNIQUE_INDEXES } = await import("@/lib/unique-indexes.mjs");
  for (const file of fs.readdirSync(path.join(ROOT, "src/models"))) {
    // The app reads users through BetterAuthUser, so this one never makes its index.
    if (file !== "User.ts") await import(`@/models/${file}`);
  }
  const declared = Object.values(mongoose.models).flatMap((model) =>
    model.schema.indexes().filter(([, options]) => options.unique).map(([key]) => [model.collection.name, key])
  );
  const sorted = (list) => list.map((entry) => JSON.stringify(entry)).sort();
  same("The list holds every unique index of the models", sorted(UNIQUE_INDEXES.map((i) => [i.collection, i.key])), sorted(declared));
  same("and nothing else", sorted(Object.entries(INDEXES)), sorted(declared));
}

// ── The throwaway database ──────────────────────────────────────────────────
const SECRET = "Private description";
const EMAIL = "someone@example.com";
const DAY = "2026-05-03";

/** A server where a database can be made, or null. */
async function server() {
  const file = path.join(ROOT, ".env.local");
  const uri = process.env.CHECK_MONGODB_URI
    || (fs.existsSync(file) ? fs.readFileSync(file, "utf8").match(/^\s*MONGODB_URI\s*=\s*(.+?)\s*$/m)?.[1] : null);
  if (!uri) return null;
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
  try {
    await client.db(DB).collection("transactions").insertOne({});
    return { uri, client, db: client.db(DB) };
  } catch {
    await client.close();
    return null;
  }
}

/** Loads a file that changes the driver before the script starts. */
function hookFile(name, body) {
  const file = path.join(TEMP, name);
  const driver = pathToFileURL(path.join(ROOT, "node_modules/mongodb/lib/index.js")).href;
  fs.writeFileSync(file, `import mongodb from ${JSON.stringify(driver)};\n${body}`);
  return file;
}

async function repairs({ uri, client, db }) {
  process.env.MONGODB_URI = uri;
  process.env.MONGODB_DB_NAME = DB;
  // As when old rows kept the app from making its indexes.
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
  const { createTransactions, buildFingerprint } = await import("@/services/transaction.service");
  const transactions = db.collection("transactions");

  const people = [new BSON.ObjectId(), new BSON.ObjectId()];
  const [ana, ben] = people.map(String);
  const row = (amount, date = DAY) => ({ date, amount, title: SECRET });
  const save = (user, name, rows, type = "wallet") => createTransactions(rows, user, { max: 10_000, isDemo: false }, name, type);
  const counts = ({ inserted, duplicates }) => [inserted, duplicates];

  /** Every row and index of the database. */
  async function everything() {
    const names = (await db.listCollections().toArray()).map(({ name }) => name).sort();
    return Promise.all(names.map(async (name) => BSON.EJSON.stringify([
      name, await db.collection(name).find().sort({ _id: 1 }).toArray(), await db.collection(name).indexes(),
    ], { relaxed: false })));
  }
  const unchanged = async (name, before) => same(name, await everything(), before);
  const isUnique = async (collection) => (await db.collection(collection).indexes().catch(() => []))
    .some((i) => i.unique && JSON.stringify(i.key) === JSON.stringify(INDEXES[collection]));
  const reset = async () => {
    await db.dropDatabase();
    await db.collection("user").insertMany(people.map((_id) => ({ _id })));
  };
  const apply = (options) => repair(["--db", DB, "--apply"], { uri, ...options });
  const backups = (home = TEMP) => {
    const dir = path.join(home, "spendwise-backups");
    return fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => path.join(dir, f)) : [];
  };

  // ── A database with old rows and no index ──
  await reset();
  const may = [row(100), row(100), row(250.5), row(40, "2026-05-09")];
  const june = [row(75, "2026-06-01"), row(75, "2026-06-01"), row(75, "2026-06-01")];
  const july = [row(10, "2026-07-01"), row(20, "2026-07-02")];
  const first = await save(ana, `May of ${EMAIL}`, may);
  await save(ana, "May again", may);
  await save(ana, "June", june);
  await save(ana, "July", july, "credit_card");
  await save(ana, "Early July", july.slice(0, 1), "credit_card");
  // Shares a row with July, and has one of its own.
  await save(ana, "Late July", [july[1], row(30, "2026-07-03")], "credit_card");
  // The same rows, but of another account, and from another source.
  await save(ben, "May of Ben", may);
  await save(ana, "May in cash", may.slice(2), "cash");
  await save(ana, "August", [row(60, "2026-08-01"), row(60, "2026-08-01")]);
  const number = (amount, day, n) => buildFingerprint(new Date(day), amount, "wallet", n);
  await transactions.deleteOne({ fingerprint: number(60, "2026-08-01", 0) });
  // Older than fingerprints, and with one that was made from the description.
  await transactions.updateMany({ statement_id: new BSON.ObjectId(first.id) }, { $unset: { fingerprint: "" } });
  for (const { _id } of await transactions.find({ statement_name: "June" }).sort({ _id: 1 }).toArray()) {
    await transactions.updateOne({ _id }, { $set: { fingerprint: createHash("sha256").update(`old ${_id}`).digest("hex") } });
  }
  same("Without the index, a repeat is saved again", await transactions.countDocuments({ user_id: ana, date: new Date(DAY), type: "wallet" }), 6);

  const before = await everything();
  const rowsBefore = await transactions.find().sort({ _id: 1 }).toArray();
  const report = await repair(["--db", DB], { uri });
  same("The report ends well", report.code, 0);
  await unchanged("and nothing is written", before);
  check("It counts what is wrong", /no fingerprint: +4\n.*old formula: +3\n.*another row: +2\n/.test(report.out), report.out);
  check("and says which indexes are missing", Object.keys(INDEXES).every((c) => new RegExp(`${c}: +missing`).test(report.out)), report.out);
  check("It says that the connection is from the environment", report.out.includes("Connection: MONGODB_URI from the environment"), report.out);

  const today = new Date().toISOString().split("T")[0];
  const listed = report.out.slice(report.out.indexOf("Statements that look"), report.out.indexOf("  Nothing is deleted")).trim().split(/\r?\n/);
  same("It lists the statement that was imported twice, and the one that is part of another", listed, [
    "Statements that look imported twice: 2",
    `  Account ${ana}`,
    `    "May again", 4 rows, ₱490.50, imported ${today}`,
    `      all in "May of [address]", 4 rows, imported ${today}`,
    `    "Early July", 1 row, ₱10.00, imported ${today}`,
    `      all in "July", 2 rows, imported ${today}`,
  ]);

  // ── Stops before writing ──
  const blocked = path.join(TEMP, "blocked");
  fs.mkdirSync(blocked);
  fs.writeFileSync(path.join(blocked, "spendwise-backups"), "");
  const noBackup = await apply({ home: blocked });
  check("It stops when the old fingerprints cannot be saved", noBackup.code === 1 && /could not be saved/.test(noBackup.out), noBackup.out);
  for (const [what, old] of [['the old type "debit"', { type: "debit" }], ["an amount below zero", { amount: -5 }]]) {
    const { insertedId } = await transactions.insertOne({ ...rowsBefore.at(-1), ...old, _id: new BSON.ObjectId() });
    const stopped = await apply();
    check(`It stops on a row with ${what}`, stopped.code === 1 && stopped.out.includes(what) && /Nothing written/.test(stopped.out), stopped.out);
    await transactions.deleteOne({ _id: insertedId });
  }
  // Atlas refuses the list of collections, or gives an empty one and refuses the first read.
  const refuse = `async () => { throw new mongodb.MongoServerError({ code: 8000, codeName: "AtlasError", message: "user is not allowed to do action" }); }`;
  for (const [n, [list, read]] of [[refuse, "null"], ["async () => false", refuse]].entries()) {
    const hook = hookFile(`refusal-${n}.mjs`, `const read = ${read};
    mongodb.Db.prototype.listCollections = () => ({ hasNext: ${list} });
    if (read) mongodb.Collection.prototype.findOne = read;`);
    const refused = await apply({ hook });
    check(`It says so when the database refuses ${n ? "a read" : "the user"}`,
      refused.code === 1 && /refused this user/.test(refused.out) && !/does not exist/.test(refused.out), refused.out);
  }
  const wrong = await repair(["--db", `${DB}-x`, "--apply"], { uri });
  check("It stops on a wrong name", wrong.code === 1 && /does not exist/.test(wrong.out), wrong.out);
  same("and makes no database", (await client.db("admin").admin().listDatabases({ nameOnly: true })).databases.filter(({ name }) => name === `${DB}-x`), []);
  const noName = await repair(["--apply", "--db"], { uri });
  check("It stops without a name", noName.code === 1 && /needs a database name/.test(noName.out), noName.out);
  const invalid = await repair(["--db", DB], { uri: "mongodb://someone:Private-password@@bad" });
  check("It stops on a connection string that is not one", invalid.code === 1 && /not a connection string/.test(invalid.out), invalid.out);
  await unchanged("None of these wrote anything", before);
  same("or saved a file", backups().length, 0);

  // ── Repairs ──
  const applied = await apply();
  same("The repair ends well", applied.code, 0);
  const rowsAfter = await transactions.find().sort({ _id: 1 }).toArray();
  const without = (rows) => rows.map((r) => BSON.EJSON.stringify({ ...r, fingerprint: null }, { relaxed: false }));
  same("No row is gone, and only fingerprints changed", without(rowsAfter), without(rowsBefore));
  const keeps = rowsBefore.map((r, n) => r.fingerprint && r.statement_name !== "June"
    && !rowsBefore.slice(0, n).some((o) => o.user_id === r.user_id && o.fingerprint === r.fingerprint));
  const right = (rows) => rows.filter((r, n) => keeps[n]).map((r) => r.fingerprint);
  same("Right fingerprints are kept", right(rowsAfter), right(rowsBefore));
  same("also when an earlier equal row was deleted", rowsAfter.find((r) => r.statement_name === "August").fingerprint, number(60, "2026-08-01", 1));
  for (const collection of Object.keys(INDEXES)) check(`The unique index on ${collection} is there`, await isUnique(collection));

  const [file] = backups();
  const saved = file ? BSON.EJSON.parse(fs.readFileSync(file, "utf8")) : [];
  same("The saved file holds only ids and fingerprints", [...new Set(saved.flatMap(Object.keys))].sort(), ["_id", "fingerprint"]);

  const again = await apply();
  check("A second run has nothing to write", again.code === 0 && /nothing to write/.test(again.out) && backups().length === 1, again.out);

  const imports = [];
  for (const args of [
    [ana, "May", may], [ana, "June", june], [ana, "July", july, "credit_card"], [ben, "May", may], [ana, "Cash", may.slice(2), "cash"],
  ]) imports.push(counts(await save(...args).catch(() => ({}))));
  same("After it, importing the same statements adds nothing", imports, [[0, 4], [0, 3], [0, 2], [0, 4], [0, 2]]);
  same("and a new one is saved", counts(await save(ana, "New", [row(1, "2026-09-01")])), [1, 0]);
  await transactions.deleteOne({ statement_name: "New" });

  await transactions.dropIndex("user_id_1_fingerprint_1").catch(() => {});
  for (const { _id, fingerprint } of saved) {
    await transactions.updateOne({ _id }, fingerprint === undefined ? { $unset: { fingerprint: "" } } : { $set: { fingerprint } });
  }
  same("The saved file brings the old fingerprints back",
    (await transactions.find().sort({ _id: 1 }).toArray()).map((r) => r.fingerprint), rowsBefore.map((r) => r.fingerprint));

  // ── Rows that are added while it runs ──
  const conflict = hookFile("conflict.mjs", `const build = mongodb.Collection.prototype.createIndex;
  mongodb.Collection.prototype.createIndex = async function (...args) {
    if (this.collectionName === "transactions") {
      const { _id, ...row } = await this.findOne({ fingerprint: { $exists: true } });
      await this.insertOne(row);
    }
    return build.apply(this, args);
  };`);
  const late = await apply({ hook: conflict });
  check("It says to run it again when a repeat was added meanwhile", late.code === 1 && /Run it again/.test(late.out) && !(await isUnique("transactions")), late.out);
  const second = await apply();
  check("and then it succeeds", second.code === 0 && (await isUnique("transactions")), second.out);
  same("with the added row still there", await transactions.countDocuments(), rowsBefore.length + 1);

  // ── The other indexes ──
  for (const collection of ["chatusages", "payments", "cardpayments"]) {
    await db.collection(collection).dropIndexes().catch(() => {});
  }
  await db.collection("chatusages").insertMany([1, 2, 3].map((count) => ({ user_id: ana, period: count < 3 ? "day:2026-05-03" : "month:2026-05", count })));
  await db.collection("payments").insertOne({ user_id: ana, checkout_session_id: "one" });
  await db.collection("cardpayments").createIndex(INDEXES.cardpayments);
  const held = await db.collection("chatusages").find().toArray();
  const others = await apply();
  check("It says how many rows break another index", others.code === 1 && /chatusages: +missing, and 2 rows break it/.test(others.out) && /Not finished.*chatusages/.test(others.out), others.out);
  same("and leaves them alone", [await isUnique("chatusages"), await db.collection("chatusages").find().toArray()], [false, held]);
  check("It builds one that no row breaks", await isUnique("payments"));
  check("and replaces one that lets repeats through", /cardpayments: +does not refuse/.test(others.out) && (await isUnique("cardpayments")), others.out);

  // ── Health ──
  same("/api/health is red with an index missing", await health(uri), UNHEALTHY);
  await db.collection("chatusages").deleteOne({ count: 2 });
  same("The last index is built once its rows are gone", (await apply()).code, 0);
  same("and /api/health is green", await health(uri), HEALTHY);
  for (const [collection, key] of Object.entries(INDEXES)) {
    await db.collection(collection).dropIndex(Object.entries(key).flat().join("_"));
    const missing = await health(uri);
    await db.collection(collection).createIndex(key);
    same(`/api/health is red without the one on ${collection}, or with one that is not unique`, [missing, await health(uri)], [UNHEALTHY, UNHEALTHY]);
    await db.collection(collection).dropIndexes();
    await db.collection(collection).createIndex(key, { unique: true });
  }
  await transactions.dropIndex("user_id_1_fingerprint_1");
  const [bad, fixed, kept, later] = await health(uri, DB, OFTEN);
  same("Five requests together ask the database once, for its four collections", bad, [503, 503, 503, 503, 503, 4]);
  same("A bad answer is not kept", fixed, [200, 200, 200, 200, 200, 8]);
  same("and a good one is, for a minute", [kept, later], [[200, 200, 200, 200, 200, 8], [503, 503, 503, 503, 503, 12]]);
  same("It is red on an empty database", await health(uri, `${DB}-x`), UNHEALTHY);

  const printed = outputs.join("\n");
  const password = uri.match(/\/\/[^:/]+:([^@]+)@/)?.[1];
  same("Nothing private was printed", [uri, password, "mongodb://", "mongodb+srv://", "Private-password", SECRET, EMAIL].filter((text) => text && printed.includes(text)), []);
}

// ── Run ─────────────────────────────────────────────────────────────────────
let throwaway = null;
try {
  await runningApp();
  await listMatchesModels();

  const started = Date.now();
  const dead = await health("mongodb://127.0.0.1:9");
  same("/api/health is red when the database does not answer", dead, UNHEALTHY);
  check("and says so within 15 seconds", Date.now() - started < 15_000);

  // Only a report, and on a name that does not exist.
  const own = await repair(["--db", DB]);
  check("Without MONGODB_URI the connection is from .env.local", own.code === 1 && /from \.env\.local|set MONGODB_URI/.test(own.out), own.out);
  check("and what it then says is plain", /does not exist|refused this user|No connection/.test(own.out), own.out);

  throwaway = await server();
  if (throwaway) await repairs(throwaway);
  else console.log("SKIP  The repair: no server to make a throwaway database on. Set CHECK_MONGODB_URI");
} catch (error) {
  check("The check ran to its end", false, error.stack);
} finally {
  await mongoose.disconnect();
  await throwaway?.db.dropDatabase();
  await throwaway?.client.close();
  fs.rmSync(TEMP, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
