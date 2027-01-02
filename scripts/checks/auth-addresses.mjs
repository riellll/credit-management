// Local-only check that only the sign-in addresses the app uses answer. Every
// other address under /api/auth/ must get the app's own 404, whose text is "Not
// Found", because the sign-in library saves a row for any address that reaches it.
// The library's own 404 has no text, so the text shows which of the two answered.
//
// It makes one demo account, so it needs no seeded session, and deletes it.
//
//   node scripts/checks/auth-addresses.mjs [baseUrl]

import http from "node:http";

const BASE = process.argv.slice(2).find((a) => a.startsWith("http")) ?? "http://localhost:3000";
const { hostname, port } = new URL(BASE);
const CLOSED = [404, "Not Found"];

/** Everything else the library offers, with a method it answers to. */
const UNUSED = [
  ["GET", "/verify-email"],
  ["GET", "/list-sessions"],
  ["GET", "/list-accounts"],
  ["GET", "/account-info"],
  ["GET", "/reset-password/token"],
  ["GET", "/delete-user/callback"],
  ["POST", "/sign-up/email"],
  ["POST", "/sign-in/email"],
  ["POST", "/reset-password"],
  ["POST", "/request-password-reset"],
  ["POST", "/verify-password"],
  ["POST", "/change-password"],
  ["POST", "/change-email"],
  ["POST", "/send-verification-email"],
  ["POST", "/update-user"],
  ["POST", "/update-session"],
  ["POST", "/delete-user"],
  ["POST", "/delete-anonymous-user"],
  ["POST", "/link-social"],
  ["POST", "/unlink-account"],
  ["POST", "/refresh-token"],
  ["POST", "/get-access-token"],
  ["POST", "/revoke-session"],
  ["POST", "/revoke-other-sessions"],
  // Last, because where it is open it ends the session the others are asked with. The
  // demo account is then left behind for the demo cleanup.
  ["POST", "/revoke-sessions"],
];

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${!passed && detail ? ` — ${detail}` : ""}`);
}
const brief = (value) => (JSON.stringify(value) ?? "undefined").slice(0, 300);
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)}, expected ${brief(want)}`);

/** Sends the address exactly as it is written here. fetch() would tidy up dots and slashes first. */
function sendOnce(method, path, { cookie = "", body = "{}" } = {}) {
  const headers = { origin: BASE, cookie };
  if (method === "POST") Object.assign(headers, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname, port, path, method, headers, agent: false, timeout: 30_000 }, async (response) => {
      try {
        let text = "";
        for await (const part of response.setEncoding("utf8")) text += part;
        const { location, "set-cookie": cookies = [] } = response.headers;
        resolve({ status: response.statusCode, text, location, cookie: cookies.map((c) => c.split(";")[0]).join("; ") });
      } catch (error) {
        reject(error);
      }
    });
    request.on("timeout", () => request.destroy(new Error(`no answer from ${path.slice(0, 80)}`)));
    request.on("error", reject);
    request.end(method === "POST" ? body : undefined);
  });
}
/** Next.js sends double slashes and a slash at the end on to the plain address, so this follows. */
async function send(method, address, options) {
  let answer = await sendOnce(method, `/api/auth${address}`, options);
  for (let hops = 0; answer.status === 308 && hops < 3; hops++) answer = await sendOnce(method, answer.location, options);
  return answer;
}
const answerTo = async (method, address, options) => {
  const { status, text } = await send(method, address, options);
  return [status, text];
};
/** One line for a group: which of these addresses did not get the app's own 404. */
async function allClosed(name, requests, options) {
  const open = [];
  for (const [method, address] of requests) {
    const answer = await answerTo(method, address, options);
    if (JSON.stringify(answer) !== JSON.stringify(CLOSED)) open.push(`${method} ${address.slice(0, 40)} ${answer[0]}`);
  }
  check(`${name} (${requests.length})`, !open.length, `${open.length} reached the library: ${open.join(", ")}`);
}

async function closedAddresses(cookie) {
  const madeUp = ["/", "/callback/", "/reset-password/", "/sign-in/"].flatMap((start) =>
    ["made-up", "x".repeat(12_000)].flatMap((end) => ["GET", "POST"].map((method) => [method, start + end])));
  await allClosed("Made-up addresses, short and long, are closed", madeUp);
  await allClosed("Unused addresses of the library are closed without a session", UNUSED);
  await allClosed("and with a demo session", UNUSED, { cookie });

  await allClosed("GET on a POST address is closed", ["/sign-in/social", "/sign-in/anonymous", "/sign-out"].map((a) => ["GET", a]));
  await allClosed("POST on a GET address is closed", ["/get-session", "/callback/google", "/error", "/ok"].map((a) => ["POST", a]), { cookie });
}

async function spellings() {
  await allClosed("Other spellings of a listed address are closed", [
    ["GET", "/OK"], ["GET", "/Get-Session"], ["GET", "/o%6B"], ["GET", "/get%2Dsession"], ["GET", "/get%2dsession"],
    ["GET", "/callback%2Fgoogle"], ["GET", "/callback/google%2Fx"], ["GET", "/callback/google%2F..%2Fx"], ["GET", "/x/..%2Fok"],
    ["GET", "/ok%20"], ["GET", "/ok%3Fx"], ["GET", "/ok;x"], ["GET", "/ok.json"],
    ["POST", "/Sign-Out"], ["POST", "/sign%2Dout"], ["POST", "/sign-in%2Fsocial"], ["POST", "/sign-in%2Fanonymous"],
  ]);
  await allClosed("Extra parts after a listed address are closed", [
    ["GET", "/ok/x"], ["GET", "/callback/google/x"], ["GET", "/get-session/ok"], ["POST", "/sign-out/x"], ["POST", "/sign-in/social/x"],
  ]);
  await allClosed("An unused address is closed by way of a listed one too", [
    ["GET", "/ok/../list-sessions"], ["GET", "/ok/%2e%2e/list-sessions"], ["GET", "//list-sessions"], ["GET", "/list-sessions/"],
    ["GET", "/list-sessions?x=/ok"], ["GET", "/callback//github"], ["POST", "/sign-out/../update-user"], ["POST", "//update-user"],
  ]);

  const ok = await answerTo("GET", "/ok");
  same("The address of the live check answers", ok, [200, '{"ok":true}']);
  for (const address of ["/ok?x=1", "/ok?x=/../list-sessions", "//ok", "/ok/", "/x/../ok"]) {
    same(`${address} is that same address`, await answerTo("GET", address), ok);
  }
}

async function signingIn(cookie, id) {
  same("Without a session, the session is empty", await answerTo("GET", "/get-session"), [200, "null"]);
  const session = JSON.parse((await send("GET", "/get-session?disableCookieCache=true", { cookie })).text);
  same("With one, it is the demo account's", session?.user?.id, id);
  same("Signing out answers", (await send("POST", "/sign-out")).status, 200);

  // What the login page sends.
  const start = await send("POST", "/sign-in/social", { body: JSON.stringify({ provider: "google", callbackURL: "/" }) });
  const google = start.status === 200 ? new URL(JSON.parse(start.text).url) : null;
  same("Google sign-in starts", [start.status, google?.origin], [200, "https://accounts.google.com"]);
  same("Google is asked to come back to the listed address", new URL(google?.searchParams.get("redirect_uri") ?? BASE).pathname, "/api/auth/callback/google");
  check("and the state cookie is set", /(^|; )(__Secure-)?better-auth\.state=./.test(start.cookie), start.cookie.replace(/=[^;]*/g, "=…"));

  // What Google sends back when the visitor presses Cancel.
  const state = encodeURIComponent(google?.searchParams.get("state") ?? "");
  const back = await send("GET", `/callback/google?error=access_denied&state=${state}`, { cookie: start.cookie });
  const target = new URL(back.location ?? BASE, BASE);
  same("Coming back from Google after Cancel goes to the error page", [back.status, target.pathname, target.searchParams.get("error")], [302, "/api/auth/error", "access_denied"]);
  // A page on a development server, and on to the app's first page on a production one.
  const page = await sendOnce("GET", target.pathname + target.search);
  check("which answers", page.status === 200 ? page.text.includes("access_denied") : page.status === 302 && /[?&]error=access_denied/.test(page.location), `${page.status} ${page.location ?? brief(page.text)}`);
}

const demo = await send("POST", "/sign-in/anonymous");
same("A demo account starts", demo.status, 200);
if (demo.status === 200) {
  const part = (name, run) => run().catch((e) => check(`${name}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]));
  try {
    await part("Signing in", () => signingIn(demo.cookie, JSON.parse(demo.text).user.id));
    await part("Spellings", spellings);
    await part("Closed addresses", () => closedAddresses(demo.cookie));
  } finally {
    const ended = await sendOnce("POST", "/api/demo/exit", { cookie: demo.cookie }).catch((e) => ({ status: e.message }));
    same("The demo account is deleted", ended.status, 200);
  }
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
