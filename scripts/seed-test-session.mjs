// Local testing helper — mints a valid app session without going through Google.
//
// Why this exists: Google blocks sign-in from automation-controlled browsers,
// so Playwright can never complete the OAuth flow itself. But the OAuth flow
// only ever produces one thing: a signed `better-auth.session_token` cookie.
// This script creates that session directly against your own dev database and
// writes the cookie to `.auth-session-cookie`, which
// scripts/edge-google-session.mjs picks up automatically.
//
// It only touches the database named by MONGODB_DB_NAME in .env.local (your
// dev DB). Sessions it creates are tagged userAgent "playwright-local-testing"
// so they're easy to spot and delete:
//
//   node scripts/seed-test-session.mjs --clean     removes sessions it created
//
// Usage:
//   node scripts/seed-test-session.mjs                  (uses the only user, or pass an email)
//   node scripts/seed-test-session.mjs you@example.com
//   node scripts/seed-test-session.mjs --clean

import { MongoClient, ObjectId } from "mongodb";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const COOKIE_FILE = path.join(ROOT, ".auth-session-cookie");
const TAG = "playwright-local-testing";
const SESSION_DAYS = 7;

function readEnv() {
  const env = {};
  const raw = fs.readFileSync(path.join(ROOT, ".env.local"), "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  return env;
}

const env = readEnv();
if (!env.MONGODB_URI) throw new Error("MONGODB_URI missing from .env.local");
if (!env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET missing from .env.local");

const arg = process.argv[2];
const client = new MongoClient(env.MONGODB_URI);
await client.connect();
const db = client.db(env.MONGODB_DB_NAME || "credit-management");

if (arg === "--clean") {
  const res = await db.collection("session").deleteMany({ userAgent: TAG });
  console.log(`Removed ${res.deletedCount} seeded test session(s).`);
  if (fs.existsSync(COOKIE_FILE)) {
    fs.unlinkSync(COOKIE_FILE);
    console.log("Deleted .auth-session-cookie");
  }
  await client.close();
  process.exit(0);
}

// Pick the target user.
const query = arg ? { email: arg } : {};
const users = await db.collection("user").find(query).limit(10).toArray();

if (users.length === 0) {
  console.error(arg ? `No user found with email ${arg}` : "No users in the database.");
  console.error("Sign in through the app once in a normal browser first.");
  await client.close();
  process.exit(1);
}
if (users.length > 1 && !arg) {
  console.error("Multiple users found — pass the email you want:");
  for (const u of users) console.error(`  node scripts/seed-test-session.mjs ${u.email}`);
  await client.close();
  process.exit(1);
}

const user = users[0];

// Mint a session row matching better-auth's own shape.
const token = crypto.randomBytes(24).toString("base64url").slice(0, 32);
const now = new Date();
const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);

await db.collection("session").insertOne({
  token,
  userId: user._id instanceof ObjectId ? user._id : new ObjectId(String(user._id)),
  expiresAt,
  createdAt: now,
  updatedAt: now,
  ipAddress: "127.0.0.1",
  userAgent: TAG,
});

// Sign it exactly the way better-call's serializeSignedCookie does:
// encodeURIComponent(`${value}.${base64(HMAC-SHA256(secret, value))}`)
const signature = crypto
  .createHmac("sha256", env.BETTER_AUTH_SECRET)
  .update(token)
  .digest("base64");
const cookieValue = encodeURIComponent(`${token}.${signature}`);

fs.writeFileSync(COOKIE_FILE, cookieValue, "utf8");

console.log(`Seeded a session for ${user.email}`);
console.log(`  isOnboarded: ${user.isOnboarded}`);
console.log(`  expires:     ${expiresAt.toISOString()}`);
console.log(`  database:    ${db.databaseName}`);
console.log(`Wrote cookie to .auth-session-cookie (gitignored).`);
console.log(`\nNow run:  node scripts/edge-google-session.mjs`);

await client.close();
