import { ArrowLeftRight, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { BalanceCheck } from "@/services/pdf.service";
import { plural } from "@/lib/utils";

/** Whether the rows add up to the balances printed on the statement. */
function balanceMessage({ rows, checked, matching, complete }: BalanceCheck, marked: number): string {
  const wrong = checked - matching;
  if (marked > 0) {
    const which = rows === 1 ? "The row" : `${marked} of ${rows} rows`;
    return `${which} ${marked === 1 ? "does" : "do"} not match the balances printed on the statement. Compare the marked ${marked === 1 ? "row" : "rows"} with it. A row may also be missing.`;
  }
  if (!complete) return "A row may be missing or misread. Compare this list with the statement.";
  if (wrong > 0) {
    return `${plural(wrong, "row")} did not match the balances printed on the statement. You have changed or removed ${wrong === 1 ? "it" : "them"}.`;
  }
  if (checked === 0) return "The statement has no earlier balance to check this against.";
  if (rows === 1) return "The row matches the balances printed on the statement.";
  if (checked === rows) return `All ${plural(rows, "row")}, money received included, match the balances printed on the statement.`;
  return `${matching} of ${rows} rows ${matching === 1 ? "matches" : "match"} the balances printed on the statement, money received included. The oldest row has no earlier balance to check against.`;
}

interface Props {
  check: BalanceCheck;
  /** Rows still marked as not matching their balance. */
  marked: number;
  /** Rows still in the list that may be a move between the user's own accounts. */
  transfers: number;
}

/** What is known about a statement that prints a balance on every row. */
export default function StatementCheck({ check, marked, transfers }: Props) {
  const passed = check.complete && check.checked > 0 && check.matching === check.checked;
  const warning = !check.complete || marked > 0;
  return (
    <div
      className="flex flex-col gap-2"
      style={{
        marginBottom: "16px",
        padding: "10px 12px",
        borderRadius: "8px",
        border: `1px solid ${warning ? "#F4A13A" : "var(--border-base)"}`,
        backgroundColor: "var(--surface-subtle)",
        fontSize: "12px",
        color: "var(--text-medium)",
      }}
    >
      <p className="flex gap-2">
        {warning ? (
          <TriangleAlert size={15} color="#F4A13A" className="shrink-0 mt-px" aria-hidden />
        ) : passed ? (
          <CircleCheck size={15} color="#36B76B" className="shrink-0 mt-px" aria-hidden />
        ) : (
          <Info size={15} color="var(--text-secondary)" className="shrink-0 mt-px" aria-hidden />
        )}
        <span>{balanceMessage(check, marked)}</span>
      </p>
      {transfers > 0 && (
        <p className="flex gap-2">
          <ArrowLeftRight size={15} color="#F4A13A" className="shrink-0 mt-px" aria-hidden />
          <span>
            {transfers === 1 ? "1 row may be a move" : `${transfers} rows may be moves`} between your own accounts. If you
            also record the other account, counting both sides counts the money twice. Remove {transfers === 1 ? "it" : "them"} in
            that case.
          </span>
        </p>
      )}
    </div>
  );
}

/** Notes under a row of the review table. */
export function RowMarks({ id, balanceMismatch, mayBeTransfer }: { id: string; balanceMismatch?: boolean; mayBeTransfer?: boolean }) {
  if (!balanceMismatch && !mayBeTransfer) return null;
  return (
    <div id={id} className="flex flex-col gap-0.5 px-3 pb-1.5" style={{ fontSize: "11px", color: "var(--text-medium)" }}>
      {balanceMismatch && (
        <p className="flex gap-1.5">
          <TriangleAlert size={12} color="#F4A13A" className="shrink-0 mt-0.5" aria-hidden />
          Does not match the printed balance. Check the amount. A row next to it may be missing.
        </p>
      )}
      {mayBeTransfer && (
        <p className="flex gap-1.5">
          <ArrowLeftRight size={12} color="#F4A13A" className="shrink-0 mt-0.5" aria-hidden />
          May be a move between your own accounts.
        </p>
      )}
    </div>
  );
}
