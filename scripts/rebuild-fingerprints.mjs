// Repairs the duplicate protection of a database: the fingerprint of every
// transaction, and the unique indexes that refuse a repeat.
//
// Run it on a database that is older than those indexes, and after changing
// buildFingerprint() in transaction.service.ts. MongoDB does not build a unique
// index while stored rows break it, and the app gets no error. Without the
// index, importing a statement again saves every row again.
//
//   node scripts/rebuild-fingerprints.mjs                     # report only
//   node scripts/rebuild-fingerprints.mjs --apply             # write
//   node scripts/rebuild-fingerprints.mjs --db spendwise-prod # another database
//
// The connection is MONGODB_URI from the environment when that is set, and
// otherwise the one in .env.local, whose user may not be allowed into another
// database. In PowerShell, this keeps it out of the history:
//
//   $env:MONGODB_URI = Read-Host "Connection string"
//   Remove-Item Env:MONGODB_URI                               # when done
//
// The fingerprint is date | amount | type | number, where the number tells equal
// rows of one account apart. A row keeps a right one. Every other row gets the
// lowest free number, so two copies of a statement both stay, and importing it
// again matches them.
//
// It never deletes a row. Statements that look imported twice are listed, for
// the owner to decide. It stops on rows of the model before spending-only, which
// migrate-to-spending-model.mjs changes, and that script does delete some.
//
// The old fingerprints are saved first, outside the repo, in
// <home>/spendwise-backups/. To undo, drop the index user_id_1_fingerprint_1 and
// put them back. A row without one in the file had none.

import { BSON, MongoClient, MongoError } from "mongodb";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasKey, isProtected, UNIQUE_INDEXES } from "../src/lib/unique-indexes.mjs";

const SOURCES = ["credit_card", "bank", "wallet", "cash"];
/** Equal rows in one import, so the highest number a right fingerprint can have. MAX_IMPORT_ROWS in the app. */
const MAX_EQUAL_ROWS = 2000;

const DUPLICATE_KEY = 11000;
/** Another run of this script, building the same index, can stop it. */
const INDEX_BUILD_STOPPED = 276;
const NAMESPACE_NOT_FOUND = 26;
/** Unauthorized, AuthenticationFailed, and Atlas's own code for both. */
const REFUSED = [13, 18, 8000];

/** An end that was foreseen. Its message is safe to show. */
class Stop extends Error {}

const APPLY = process.argv.includes("--apply");
const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const dayOf = (date) => date.toISOString().split("T")[0];

// ── What to connect to ──────────────────────────────────────────────────────
function settings() {
  const file = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), ".env.local");
  const env = {};
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/) : []) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }

  const flag = process.argv.indexOf("--db");
  const name = flag === -1 ? env.MONGODB_DB_NAME || "credit-management" : process.argv[flag + 1];
  // The name is not repeated, as it could be a connection string by mistake.
  if (!name || name.startsWith("--") || !/^[\w-]{1,63}$/.test(name)) throw new Stop("--db needs a database name.");

  const uri = process.env.MONGODB_URI || env.MONGODB_URI;
  if (!uri) throw new Stop("No connection: set MONGODB_URI in the environment or in .env.local.");
  return { name, uri, from: process.env.MONGODB_URI ? "MONGODB_URI from the environment" : "MONGODB_URI from .env.local" };
}

function clientFor({ uri, from }) {
  try {
    return new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  } catch {
    throw new Stop(`Nothing written: ${from} is not a connection string.`);
  }
}

// ── Fingerprints ────────────────────────────────────────────────────────────
/** Why no fingerprint can be made for a row, or null. */
function problemOf({ type, amount, date }) {
  if (type === "debit") return 'have the old type "debit"';
  if (typeof amount === "number" && amount < 0) return "have an amount below zero";
  const readable = SOURCES.includes(type) && Number.isFinite(amount) && date instanceof Date && !isNaN(date);
  return readable ? null : "have a type, amount or date that the app does not know";
}

const identityOf = ({ date, amount, type }) => `${dayOf(date)}|${amount.toFixed(2)}|${type}`;

/** Must give what buildFingerprint() gives. */
const fingerprintOf = (identity, number) =>
  crypto.createHash("sha256").update(`${identity}|${number}`).digest("hex");

const groupBy = (rows, keyOf) => {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (groups.has(key)) groups.get(key).push(row);
    else groups.set(key, [row]);
  }
  return groups;
};

/** The rows that need another fingerprint. `rows` has the oldest first. */
function planFingerprints(rows) {
  const changes = [];
  const reasons = { none: 0, wrong: 0, repeated: 0 };

  for (const group of groupBy(rows, (row) => `${row.user_id}|${identityOf(row)}`).values()) {
    const identity = identityOf(group[0]);
    const numbers = new Map();
    const numberOf = (fingerprint) => {
      for (let n = numbers.size; n < Math.max(MAX_EQUAL_ROWS, group.length) && !numbers.has(fingerprint); n++) {
        numbers.set(fingerprintOf(identity, n), n);
      }
      return numbers.get(fingerprint);
    };

    const taken = new Set();
    const rest = [];
    for (const row of group) {
      const number = row.fingerprint ? numberOf(row.fingerprint) : undefined;
      if (number !== undefined && !taken.has(number)) {
        taken.add(number);
        continue;
      }
      reasons[!row.fingerprint ? "none" : number === undefined ? "wrong" : "repeated"] += 1;
      rest.push(row);
    }

    let free = 0;
    for (const row of rest) {
      while (taken.has(free)) free += 1;
      taken.add(free);
      changes.push({ row, fingerprint: fingerprintOf(identity, free) });
    }
  }
  return { changes, reasons };
}

// ── Statements that look imported twice ─────────────────────────────────────
/**
 * Statements whose rows are all in another statement of the same account and
 * source. Of two equal ones, that is the later one.
 */
function findCopies(rows) {
  const statements = [...groupBy(rows, (row) => `${row.user_id}|${row.type}|${row.statement_id}`).values()].map(
    (own, order) => {
      const counts = new Map();
      for (const row of own) counts.set(identityOf(row), (counts.get(identityOf(row)) ?? 0) + 1);
      return { order, rows: own, counts, user: String(own[0].user_id) };
    }
  );

  const holders = new Map();
  for (const statement of statements) {
    for (const identity of statement.counts.keys()) {
      const key = `${statement.user}|${identity}`;
      if (holders.has(key)) holders.get(key).push(statement);
      else holders.set(key, [statement]);
    }
  }

  return statements.flatMap((copy) => {
    const [first] = copy.counts.keys();
    const other = holders.get(`${copy.user}|${first}`).find(
      (candidate) =>
        candidate !== copy &&
        (candidate.rows.length > copy.rows.length ||
          (candidate.rows.length === copy.rows.length && candidate.order < copy.order)) &&
        [...copy.counts].every(([identity, count]) => (candidate.counts.get(identity) ?? 0) >= count)
    );
    return other ? [{ copy, other }] : [];
  });
}

/** Names are typed by people, so they can hold an address or codes for the terminal. */
const nameOf = ({ rows: [row] }) =>
  `"${String(row.statement_name ?? "").replace(/\p{C}/gu, "").replace(/\S+@\S+/g, "[address]")}"`;
const importedOn = ({ rows: [row] }) => dayOf(row.createdAt instanceof Date ? row.createdAt : row._id.getTimestamp());

function printCopies(copies) {
  console.log(`\nStatements that look imported twice: ${copies.length}`);
  if (!copies.length) return;
  for (const [user, own] of groupBy(copies, ({ copy }) => copy.user)) {
    console.log(`  Account ${user}`);
    for (const { copy, other } of own) {
      const total = copy.rows.reduce((sum, { amount }) => sum + amount, 0);
      const money = total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      console.log(`    ${nameOf(copy)}, ${plural(copy.rows.length, "row")}, ₱${money}, imported ${importedOn(copy)}`);
      console.log(`      all in ${nameOf(other)}, ${plural(other.rows.length, "row")}, imported ${importedOn(other)}`);
    }
  }
  console.log("  Nothing is deleted here. Delete a real copy in the app, on Reports, and before --apply");
  console.log("  if you can. What stays is then sure to be recognised when it is imported again.");
}

// ── Indexes ─────────────────────────────────────────────────────────────────
async function indexesOf(collection) {
  try {
    return await collection.indexes();
  } catch (error) {
    if (error.code === NAMESPACE_NOT_FOUND) return []; // no row was ever stored
    throw error;
  }
}

/** How many rows share their key with another. To an index, a missing field equals null. */
async function countBreaking(collection, key) {
  const fields = Object.keys(key).map((field, n) => [`f${n}`, { $ifNull: [`$${field}`, null] }]);
  const [found] = await collection
    .aggregate([
      { $group: { _id: Object.fromEntries(fields), rows: { $sum: 1 } } },
      { $match: { rows: { $gt: 1 } } },
      { $group: { _id: null, rows: { $sum: "$rows" } } },
    ])
    .toArray();
  return found?.rows ?? 0;
}

async function buildIndex(collection, key) {
  // One on the same fields that lets repeats through is in the way of this one.
  for (const index of await indexesOf(collection)) {
    if (hasKey(index, key)) await collection.dropIndex(index.name);
  }
  await collection.createIndex(key, { unique: true });
}

// ── The run ─────────────────────────────────────────────────────────────────
/** Saves the fingerprints that are about to be replaced, and reads them back. */
function backUp(dbName, changes) {
  const dir = path.join(os.homedir(), "spendwise-backups");
  const file = path.join(dir, `fingerprints-${dbName}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  try {
    // Only for the owner, as an amount can be guessed back from a fingerprint.
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const old = changes.map(({ row }) => ({
      _id: row._id,
      ...("fingerprint" in row && { fingerprint: row.fingerprint }),
    }));
    // Extended JSON keeps the ids restorable.
    const text = BSON.EJSON.stringify(old, null, 1, { relaxed: false });
    fs.writeFileSync(file, text, { flag: "wx", mode: 0o600 });
    if (fs.readFileSync(file, "utf8") !== text) throw new Error("the file is not complete");
  } catch (error) {
    throw new Stop(`Nothing written: the old fingerprints could not be saved (${error.code ?? error.message}).`);
  }
  console.log(`\nSaved ${plural(changes.length, "old fingerprint")} to ${file}`);
}

/** Whether anything was changed, for the message when it stops half-way. */
let wrote = false;

async function main(client, { name, from }) {
  console.log(`Connection: ${from}`);
  console.log(`Database:   ${name}`);
  await client.connect();
  const db = client.db(name);
  const transactions = db.collection("transactions");

  // A mistyped name would otherwise read as "nothing to repair".
  if (!(await db.listCollections({ name: "transactions" }).hasNext())) {
    // Atlas can answer a user without access with an empty list. It refuses a read.
    await transactions.findOne({}, { projection: { _id: 1 } });
    throw new Stop(`Nothing written: "${name}" does not exist here, or has no transactions.`);
  }

  // Without the description: it is private and not needed.
  const fields = ["user_id", "date", "amount", "type", "statement_id", "statement_name", "fingerprint", "createdAt"];
  const rows = await transactions
    .find({}, { projection: Object.fromEntries(fields.map((field) => [field, 1])) })
    .sort({ _id: 1 })
    .toArray();
  console.log(`\nChecking ${plural(rows.length, "transaction")}. This can take a minute.`);
  const problems = [...groupBy(rows, problemOf)].filter(([problem]) => problem);
  const readable = rows.filter((row) => !problemOf(row));
  const { changes, reasons } = planFingerprints(readable);

  console.log(`\nTransactions:             ${rows.length}`);
  console.log(`  right fingerprint:      ${readable.length - changes.length}`);
  console.log(`  no fingerprint:         ${reasons.none}`);
  console.log(`  wrong or old formula:   ${reasons.wrong}`);
  console.log(`  same as another row:    ${reasons.repeated}`);
  for (const [problem, { length }] of problems) console.log(`  NEED A DECISION: ${length} ${problem}`);

  console.log("\nUnique indexes:");
  const missing = [];
  for (const { collection, key } of UNIQUE_INDEXES) {
    const indexes = await indexesOf(db.collection(collection));
    const label = `  ${`${collection}:`.padEnd(15)}`;
    if (isProtected(indexes, key)) {
      console.log(`${label}present`);
      continue;
    }
    const breaking = collection === "transactions" ? 0 : await countBreaking(db.collection(collection), key);
    missing.push({ collection, key, breaking });
    const state = indexes.some((index) => hasKey(index, key)) ? "does not refuse repeats" : "missing";
    console.log(`${label}${state}${breaking ? `, and ${plural(breaking, "row")} break it` : ""}`);
  }

  printCopies(findCopies(readable));

  if (problems.length) {
    throw new Stop(
      "Nothing written: the rows that need a decision come first. Their fingerprint depends on what they become."
    );
  }
  if (!APPLY) {
    console.log("\nDry run. Re-run with --apply to write.");
    return;
  }

  if (changes.length) {
    backUp(name, changes);
    wrote = true;
    const { modifiedCount } = await transactions.bulkWrite(
      changes.map(({ row, fingerprint }) => ({
        updateOne: { filter: { _id: row._id }, update: { $set: { fingerprint } } },
      })),
      { ordered: false }
    );
    console.log(`Rewrote ${plural(modifiedCount, "fingerprint")}.`);
  }
  for (const { collection, key, breaking } of missing) {
    if (breaking) continue;
    wrote = true; // before, as it can drop an index first
    await buildIndex(db.collection(collection), key);
    console.log(`Built the unique index on ${collection}.`);
  }

  const left = missing.filter(({ breaking }) => breaking).map(({ collection }) => collection);
  if (left.length) {
    throw new Stop(`Not finished: rows break the unique index on ${left.join(" and ")}. They were not changed.`);
  }
  console.log(wrote ? "\nDone." : "\nDone. There was nothing to write.");
}

/** What to say about an error. Those of the database can hold values of a row. */
function explain(error, name) {
  if (error instanceof Stop) return error.message;
  const soFar = wrote ? "It may have stopped half-way. It can be run again." : "Nothing was written.";
  // A mistake in this script. Errors with a code can name the server.
  if (!(error instanceof MongoError) && !error.code) return `${soFar}\n${error.stack}`;
  if (error.code === DUPLICATE_KEY) {
    return (
      "Not finished: rows still break a unique index, perhaps because some were added while this ran. Run it again.\n" +
      "If this happens twice, nothing is lost, but it needs a look."
    );
  }
  if (error.code === INDEX_BUILD_STOPPED) {
    return "Not finished: building an index was stopped, perhaps by another run of this script. Run it again.";
  }
  if (REFUSED.includes(error.code)) {
    return (
      `The database refused this user: it is not allowed to use "${name}", or the login is wrong. ${soFar}\n` +
      "To use another connection for one run, set MONGODB_URI in the environment."
    );
  }
  return `The database did not do what was asked (${error.name}${error.code ? `, code ${error.code}` : ""}). ${soFar}`;
}

let client;
let target;
try {
  target = settings();
  client = clientFor(target);
  await main(client, target);
} catch (error) {
  console.error(`\n${explain(error, target?.name)}`);
  process.exitCode = 1;
} finally {
  await client?.close();
}
