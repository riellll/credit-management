/**
 * Size limits for one POST /api/chat request.
 *
 * The chat quota counts requests, not tokens, and the browser decides what a
 * request carries — so without these, one "message" of allowance could ship a
 * whole context window (~200k tokens) of history. These bound the cost of a
 * single request; the quota in usage.service.ts bounds how many there are.
 *
 * Shared with the client so the input box stops at the same length the server
 * enforces.
 */

/** The longest message a user can send. */
export const MAX_MESSAGE_CHARS = 4_000;

/** Older turns beyond this are dropped, oldest first. */
export const MAX_HISTORY_MESSAGES = 20;

/**
 * Text budget across every turn sent; older turns are dropped to fit. In bytes,
 * because some scripts cost the model several times more per character.
 */
export const MAX_HISTORY_BYTES = 20_000;

/** The client attaches at most one receipt photo, to the message being sent. */
export const MAX_IMAGES_PER_REQUEST = 1;

type Block = { type: string; text?: string };
type Turn = { role: 'user' | 'assistant'; content: string | Block[] };

const encoder = new TextEncoder();

/** The size of `text` in UTF-8, which is what the limits on a request count. */
export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

/** The text of a turn. Image blocks are limited by count, not here. */
function textOf(content: Turn['content']): string {
  if (typeof content === 'string') return content;
  return content.map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('');
}

/** Characters of text in a turn. */
export function textLength(content: Turn['content']): number {
  return textOf(content).length;
}

/**
 * Keeps the newest turns that fit both history limits.
 *
 * The client replays the whole conversation on every send, so a long chat is
 * normal and is trimmed rather than rejected. The last turn (the one being
 * sent) is always kept; the result never starts with an assistant turn, which
 * the API rejects.
 */
export function trimHistory<T extends Turn>(turns: T[]): T[] {
  const kept: T[] = [];
  let bytes = 0;
  for (let i = turns.length - 1; i >= 0 && kept.length < MAX_HISTORY_MESSAGES; i--) {
    const size = byteLength(textOf(turns[i].content));
    if (kept.length > 0 && bytes + size > MAX_HISTORY_BYTES) break;
    kept.unshift(turns[i]);
    bytes += size;
  }
  while (kept.length > 1 && kept[0].role !== 'user') kept.shift();
  return kept;
}
