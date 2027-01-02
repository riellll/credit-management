import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

const { GET, POST: handlePost } = toNextJsHandler(auth);
export { GET };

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

function refuse(request: NextRequest) {
  // A route that is switched off does not exist, whatever it is sent.
  const path = request.nextUrl.pathname.replace(/^\/api\/auth/, "").replace(/\/+$/, "");
  if (auth.options.disabledPaths.includes(path)) return new NextResponse("Not Found", { status: 404 });
  return NextResponse.json({ message: "This request is too large." }, { status: 413 });
}

/**
 * The library stores some of what it is sent as it is, and one of the routes that
 * do so needs no account. So the whole request is limited before it gets there.
 */
export async function POST(request: NextRequest) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return refuse(request);
  if (!request.body) return handlePost(request);

  // Counted as well, because a request does not have to declare its size.
  const body = await readBody(request.body);
  if (!body) return refuse(request);
  return handlePost(new Request(request.url, { method: request.method, headers: request.headers, body }));
}
