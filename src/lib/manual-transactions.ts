import { OFFLINE_MESSAGE, peso } from "@/lib/utils";

/** One row as POST /api/transactions/manual accepts it. */
export type ManualRow = {
  date: string;
  description: string;
  amount: number;
  type: "wallet" | "cash";
};

/** `existing`: how many equal rows the user now has, if `added` is false or it was asked for. */
export type ManualResult = { added: boolean; existing: number };

/** At least as long as a double click takes. */
const DOUBLE_CLICK_MS = 500;

/**
 * Saves these rows, and returns a result for each. Throws an error whose message
 * is for the user; `failed` is the one for when the server gives none.
 *
 * With `existing`, it adds one row although the user has equal ones: as many as
 * they were told about. The server refuses it when there are more by now, so a
 * request that is sent twice adds one row.
 */
export async function saveManualRows(rows: ManualRow[], failed: string, existing?: number): Promise<ManualResult[]> {
  const [res] = await Promise.all([
    fetch("/api/transactions/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactions: rows, existing }),
    }).catch(() => null),
    // The added row makes room, which can move the button of the next one under
    // the pointer. Until the double click is over, no button may be pressed.
    existing !== undefined && new Promise((resolve) => setTimeout(resolve, DOUBLE_CLICK_MS)),
  ]);
  if (!res) throw new Error(OFFLINE_MESSAGE);
  // A host's own error page is not JSON.
  const json = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(json?.results)) throw new Error(json?.error || failed);
  return rows.map((_, i) => ({
    added: json.results[i]?.status === "added",
    existing: json.results[i]?.existing ?? 1,
  }));
}

/** Whether the server treats these as the same purchase. The description does not count. */
export function isEqualRow(a: Omit<ManualRow, "description">, b: Omit<ManualRow, "description">): boolean {
  return a.date === b.date && a.type === b.type && a.amount.toFixed(2) === b.amount.toFixed(2);
}

/** Why a row was not added. */
export function alreadyHave({ amount, type }: Pick<ManualRow, "amount" | "type">, existing: number): string {
  return existing === 1
    ? `You already have a ${peso(amount)} ${type} transaction on this date.`
    : `You already have ${existing} ${type} transactions of ${peso(amount)} on this date.`;
}
