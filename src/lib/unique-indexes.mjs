// The unique indexes that the app depends on. Each one is declared in a model,
// but MongoDB refuses to build it while stored rows break it, and the app gets
// no error: it then saves every repeat. So /api/health asks whether they are
// there, and scripts/rebuild-fingerprints.mjs builds them.
//
// Plain JavaScript, because that script runs without a build step.

/** @type {{ collection: string, key: Record<string, 1 | -1> }[]} */
export const UNIQUE_INDEXES = [
  // Skips a transaction that is imported or added again.
  { collection: "transactions", key: { user_id: 1, fingerprint: 1 } },
  // One counter per account and period, or the limits could be passed.
  { collection: "chatusages", key: { user_id: 1, period: 1 } },
  // One row per checkout.
  { collection: "payments", key: { checkout_session_id: 1 } },
  // Keeps a card payment from being stored twice.
  { collection: "cardpayments", key: { user_id: 1, date: 1, amount: 1, occurrence: 1 } },
];

/**
 * Whether an index covers exactly these fields, in this order.
 *
 * @param {{ key: object }} index
 * @param {object} key
 */
export const hasKey = (index, key) => JSON.stringify(index.key) === JSON.stringify(key);

/**
 * Whether one of these indexes refuses every repeat of the key. An index that is
 * not unique, or that covers only some of the rows, does not.
 *
 * @param {{ key: object, unique?: boolean, partialFilterExpression?: object }[]} indexes
 * @param {object} key
 */
export const isProtected = (indexes, key) =>
  indexes.some((index) => hasKey(index, key) && index.unique === true && !index.partialFilterExpression);
