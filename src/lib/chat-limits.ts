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

/** Text budget across every turn sent; older turns are dropped to fit. */
export const MAX_HISTORY_CHARS = 40_000;

/** The client attaches at most one receipt photo, to the message being sent. */
export const MAX_IMAGES_PER_REQUEST = 1;

type Block = { type: string; text?: string };
type Turn = { role: 'user' | 'assistant'; content: string | Block[] };

/** Characters of text in a turn. Image blocks are limited by count, not here. */
export function textLength(content: Turn['content']): number {
  if (typeof content === 'string') return content.length;
  return content.reduce((n, b) => n + (b.type === 'text' ? (b.text?.length ?? 0) : 0), 0);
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
  let chars = 0;
  for (let i = turns.length - 1; i >= 0 && kept.length < MAX_HISTORY_MESSAGES; i--) {
    const len = textLength(turns[i].content);
    if (kept.length > 0 && chars + len > MAX_HISTORY_CHARS) break;
    kept.unshift(turns[i]);
    chars += len;
  }
  while (kept.length > 1 && kept[0].role !== 'user') kept.shift();
  return kept;
}
