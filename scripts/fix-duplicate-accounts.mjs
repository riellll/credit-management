// Removes leftover duplicate login records and stops new ones being created.
//
// Better Auth refuses to sign anyone in when two `account` rows share the same
// provider + accountId ("Multiple accounts match the same accountId"), which
// reaches the user as a bare internal_server_error page. The leftovers date
// from user deletions that removed the `user` row but missed its `account` row,
// so the next sign-in created a second one.
//
// Only rows that are BOTH part of a duplicate group AND point at a user that no
// longer exists are deleted. A group without exactly one row left over is never
// guessed at: the script reports it and writes nothing.
//
// A unique index on { providerId, accountId } then enforces the rule. It is
// created here rather than declared on the Mongoose model because only the admin
// delete route loads that model, so auto-indexing could not be relied on.
//
//   node scripts/fix-duplicate-accounts.mjs                     # report only
//   node scripts/fix-duplicate-accounts.mjs --apply             # write
//   node scripts/fix-duplicate-accounts.mjs --db spendwise-prod # another database
//
// Deleted rows are backed up first, outside the repo because they can hold
// OAuth tokens: <home>/spendwise-backups/

import { BSON, MongoClient, ObjectId } from "mongodb";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APPLY = process.argv.includes("--apply");
const dbFlag = process.argv.indexOf("--db");
if (dbFlag !== -1 && (!process.argv[dbFlag + 1] || process.argv[dbFlag + 1].startsWith("--"))) {
  console.error("--db needs a database name.");
  process.exit(1);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const DB_NAME = dbFlag !== -1 ? process.argv[dbFlag + 1] : env.MONGODB_DB_NAME || "credit-management";

const INDEX_KEY = { providerId: 1, accountId: 1 };

/** Matches a user id however the row stored it. */
function userFilter(userId) {
  const forms = [userId, String(userId)];
  if (ObjectId.isValid(String(userId))) forms.push(new ObjectId(String(userId)));
  return { _id: { $in: forms } };
}

const client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });

async function main() {
  await client.connect();
  const db = client.db(DB_NAME);
  const accounts = db.collection("account");
  const users = db.collection("user");

  // A mistyped database name would otherwise read as "no duplicates".
  if (!(await db.listCollections({ name: "account" }).hasNext())) {
    throw new Error(`Database "${DB_NAME}" has no account collection on this cluster.`);
  }

  const rows = await accounts.find({}).sort({ _id: 1 }).toArray();
  const groups = new Map();
  let orphans = 0;
  for (const row of rows) {
    row.isOrphan = (await users.countDocuments(userFilter(row.userId), { limit: 1 })) === 0;
    if (row.isOrphan) orphans += 1;
    const key = JSON.stringify([row.providerId, row.accountId]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const duplicates = [...groups.values()].filter((group) => group.length > 1);

  const toDelete = [];
  let unresolved = 0;
  for (const group of duplicates) {
    const live = group.filter((row) => !row.isOrphan);
    console.log(`\n${group[0].providerId}: ${group.length} rows for one login`);
    for (const row of group) {
      console.log(`  ${row._id}  user ${row.userId}  ${row.isOrphan ? "user missing" : "user exists"}`);
    }
    if (live.length === 1) {
      toDelete.push(...group.filter((row) => row.isOrphan));
    } else {
      unresolved += 1;
      console.log(`  NEEDS A DECISION: ${live.length} of these users exist, so none is an obvious leftover.`);
    }
  }

  const indexed = (await accounts.indexes()).some(
    (index) => index.unique && JSON.stringify(index.key) === JSON.stringify(INDEX_KEY)
  );

  console.log(`\nDatabase:                 ${DB_NAME}`);
  console.log(`Login records:            ${rows.length}`);
  console.log(`Duplicate groups:         ${duplicates.length}`);
  console.log(`Leftovers to delete:      ${toDelete.length}`);
  console.log(`Other rows without a user: ${orphans - toDelete.length} (not touched)`);
  console.log(`Unique index:             ${indexed ? "present" : "missing"}`);

  if (!APPLY) {
    console.log("\nDry run. Re-run with --apply to write.");
    return;
  }
  if (unresolved) throw new Error("Nothing written: resolve the groups marked above by hand first.");

  if (toDelete.length) {
    const dir = path.join(os.homedir(), "spendwise-backups");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `account-${DB_NAME}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    // Extended JSON keeps ObjectIds and dates restorable.
    const ids = toDelete.map((row) => row._id);
    const originals = await accounts.find({ _id: { $in: ids } }).toArray();
    fs.writeFileSync(file, BSON.EJSON.stringify(originals, null, 2, { relaxed: false }), { flag: "wx" });
    const saved = BSON.EJSON.parse(fs.readFileSync(file, "utf8"));
    if (saved.length !== ids.length) throw new Error("Backup is incomplete. Nothing deleted.");
    console.log(`\nBacked up ${saved.length} row(s) to ${file}`);

    const { deletedCount } = await accounts.deleteMany({ _id: { $in: ids } });
    console.log(`Deleted ${deletedCount} row(s).`);
  }

  await accounts.createIndex(INDEX_KEY, { unique: true });
  console.log("Unique index on providerId + accountId is in place.");
}

try {
  await main();
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  await client.close();
}
