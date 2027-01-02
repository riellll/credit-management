// One-off migration to the spending-only transaction model.
//
// Three things change on every existing transaction document:
//
//   1. type "debit" -> "wallet". Wallet names the *source* of the money; debit
//      named the instrument used to reach it, which was the wrong axis.
//   2. amount -> positive magnitude. Every row is spending now, so a sign
//      carries no information. Rows that were negative under the old signed
//      convention are flipped; rows that were card purchases are already
//      positive and stay put.
//   3. fingerprint backfilled. It is a required field feeding a UNIQUE index
//      on { user_id, fingerprint }. Without this step every legacy row has a
//      missing fingerprint, Mongo reads those as null, and the index refuses
//      to build past the second document.
//
// The fingerprints made here are of an older formula, which included the
// description. The app no longer matches them, so run
// rebuild-fingerprints.mjs --apply right after this.
//
// Card bill payments and refunds are deleted rather than converted: under the
// new model they are neither spending nor income, and leaving them would
// count last month's card spending a second time.
//
//   node scripts/migrate-to-spending-model.mjs          # report only
//   node scripts/migrate-to-spending-model.mjs --apply  # write

import { MongoClient } from "mongodb";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APPLY = process.argv.includes("--apply");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}

const NON_SPEND =
  /\b(bill\s*payment|payment\s*-?\s*thank\s*you|payment\s*received|auto\s*-?\s*debit\s*payment|card\s*payment|settlement|refund|reversal|reversed|charge\s*back|chargeback|credit\s*adjustment|rebate)\b/i;

const normalizeDesc = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

const fingerprintOf = (date, amount, description, occurrence) =>
  crypto
    .createHash("sha256")
    .update(`${date.toISOString().split("T")[0]}|${amount.toFixed(2)}|${normalizeDesc(description)}|${occurrence}`)
    .digest("hex");

const client = new MongoClient(env.MONGODB_URI);
await client.connect();
const db = client.db(env.MONGODB_DB_NAME || "credit-management");
const col = db.collection("transactions");

const docs = await col.find({}).sort({ _id: 1 }).toArray();
console.log(`Found ${docs.length} transaction(s).`);

const seen = new Map();
const updates = [];
const deletions = [];

for (const doc of docs) {
  const isCardPayment = doc.type === "credit_card" && Number(doc.amount) < 0;
  if (NON_SPEND.test(String(doc.description ?? "")) || isCardPayment) {
    deletions.push(doc._id);
    continue;
  }

  const date = doc.date instanceof Date ? doc.date : new Date(doc.date);
  const amount = Math.abs(Number(doc.amount) || 0);
  const type = doc.type === "debit" ? "wallet" : doc.type;

  const key = `${doc.user_id}|${date.toISOString().split("T")[0]}|${amount.toFixed(2)}|${normalizeDesc(doc.description)}`;
  const occurrence = seen.get(key) ?? 0;
  seen.set(key, occurrence + 1);

  updates.push({
    updateOne: {
      filter: { _id: doc._id },
      update: { $set: { type, amount, fingerprint: fingerprintOf(date, amount, doc.description, occurrence) } },
    },
  });
}

const byType = {};
for (const doc of docs) byType[doc.type] = (byType[doc.type] ?? 0) + 1;

console.log(`  current types: ${JSON.stringify(byType)}`);
console.log(`  to rewrite:    ${updates.length}`);
console.log(`  to delete:     ${deletions.length} (bill payments / refunds — not spending)`);

if (!APPLY) {
  console.log("\nDry run. Re-run with --apply to write.");
  await client.close();
  process.exit(0);
}

if (deletions.length) {
  const res = await col.deleteMany({ _id: { $in: deletions } });
  console.log(`Deleted ${res.deletedCount}.`);
}
if (updates.length) {
  const res = await col.bulkWrite(updates, { ordered: false });
  console.log(`Rewrote ${res.modifiedCount}.`);
}

// The old index carried no fingerprint; drop it if a previous run left one
// behind, then let the app rebuild it from the schema on next connect.
const existing = await col.indexes();
if (existing.some((i) => i.name === "user_id_1_fingerprint_1")) {
  await col.dropIndex("user_id_1_fingerprint_1");
}
await col.createIndex({ user_id: 1, fingerprint: 1 }, { unique: true });
console.log("Unique index { user_id, fingerprint } is in place.");

const remaining = await col.countDocuments({ $or: [{ type: "debit" }, { fingerprint: { $exists: false } }] });
console.log(remaining === 0 ? "Migration complete." : `WARNING: ${remaining} row(s) still unmigrated.`);

await client.close();
