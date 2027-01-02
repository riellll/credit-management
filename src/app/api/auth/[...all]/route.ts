import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

const { GET: handleGet, POST: handlePost } = toNextJsHandler(auth);

/**
 * The only addresses of the library that answer, because the app uses no others.
 * In production the library saves a row for every address it is asked for, even one
 * that does not exist, so the rest must not reach it. A new feature of the library
 * needs its address here.
 */
const ADDRESSES = {
  GET: ["/get-session", "/callback/google", "/error", "/ok"],
  POST: ["/sign-in/social", "/sign-in/anonymous", "/sign-out"],
};

/** Compares the address as the library reads it, so no other spelling gets through. */
function isListed(method: keyof typeof ADDRESSES, request: NextRequest) {
  const { pathname } = new URL(request.url);
  return ADDRESSES[method].some((address) => pathname === `/api/auth${address}`);
}

const notFound = () => new NextResponse("Not Found", { status: 404 });
const tooLarge = () => NextResponse.json({ message: "This request is too large." }, { status: 413 });

export async function GET(request: NextRequest) {
  return isListed("GET", request) ? handleGet(request) : notFound();
}

/** The app's own requests are under 1 KB. */
const MAX_BODY_BYTES = 8 * 1024;

/** The whole body, or null as soon as it is over the limit, without waiting for the rest. */
async function readBody(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(value);
  }
}

/**
 * The library stores some of what it is sent as it is, and one of the routes that
 * do so needs no account. So the whole request is limited before it gets there.
 */
export async function POST(request: NextRequest) {
  if (!isListed("POST", request)) return notFound();
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return tooLarge();
  if (!request.body) return handlePost(request);

  // Counted as well, because a request does not have to declare its size.
  const body = await readBody(request.body);
  if (!body) return tooLarge();
  return handlePost(new Request(request.url, { method: request.method, headers: request.headers, body }));
}
