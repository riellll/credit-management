"use client";

import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { assignPayments, type CardBill, type CardBillRow } from "@/lib/card-bills";
import { statementTypeLabel } from "@/lib/transactions";
import { OFFLINE_MESSAGE } from "@/lib/utils";

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const day = (date: string) => DAY.format(new Date(`${date}T00:00:00Z`));
const peso = (amount: number) =>
  `₱${amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Deletes one row. Throws an error with a message for the user. */
async function removeRow(id: string) {
  const res = await fetch("/api/transactions", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "transaction", transaction_id: id }),
  }).catch(() => null);
  if (!res) throw new Error(OFFLINE_MESSAGE);
  if (res.ok) return; // also when the row was already gone
  const json = res.status === 401 ? await res.json().catch(() => null) : null;
  throw new Error(json?.error ?? "This could not be removed, so it still counts as spending. Please try again.");
}

interface Props {
  /** At least one, each with at least one row. */
  bills: CardBill[];
  /** A row was deleted, so lists and totals on the page are out of date. */
  onRemoved: () => void;
}

/**
 * Asks, for each wallet or bank row that looks like the payment of a card bill,
 * whether to take it out of the spending. Another bill can have the same amount,
 * so nothing is removed without a press.
 */
export default function CardBillQuestion({ bills, onRemoved }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [kept, setKept] = useState<string[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);

  // The Save button is gone, and the question may be out of view.
  useEffect(() => headingRef.current?.focus(), []);

  // The pressed button is gone too. Left alone if the user has moved on.
  useEffect(() => {
    if (answered && document.activeElement === document.body) document.getElementById(`card-bill-${answered}`)?.focus();
  }, [answered]);

  const rows = [...new Map(bills.flatMap((bill) => bill.rows).map((row) => [row.id, row])).values()].map((row) => {
    // Null once the rows removed so far account for every payment it matches.
    const payment = assignPayments(bills, [...removed, row.id])?.get(row.id);
    const result = removed.includes(row.id)
      ? "Removed from spending."
      : kept.includes(row.id)
        ? "Kept as spending."
        : !payment && "Kept as spending. The card payment is already matched by what you removed.";
    return { row, payment, result };
  });
  const done = rows.every(({ result }) => result);

  async function remove(row: CardBillRow) {
    if (removing) return;
    setRemoving(row.id);
    setError(null);
    try {
      await removeRow(row.id);
      setRemoved((prev) => [...prev, row.id]);
      setAnswered(row.id);
      onRemoved();
    } catch (err) {
      setError({ id: row.id, message: (err as Error).message });
    } finally {
      setRemoving(null);
    }
  }

  function keep(row: CardBillRow) {
    if (removing) return;
    setError(null);
    setKept((prev) => [...prev, row.id]);
    setAnswered(row.id);
  }

  return (
    <section
      aria-labelledby="card-bill-heading"
      style={{
        marginBottom: "20px",
        padding: "14px 16px",
        borderRadius: "10px",
        border: `1px solid ${done ? "var(--border-base)" : "#F4A13A"}`,
        backgroundColor: "var(--surface-subtle)",
      }}
    >
      <h3
        id="card-bill-heading"
        ref={headingRef}
        tabIndex={-1}
        className="flex items-start gap-2"
        style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}
      >
        {done ? (
          <CircleCheck size={17} color="#36B76B" className="shrink-0 mt-0.5" aria-hidden />
        ) : (
          <CircleHelp size={17} color="#F4A13A" className="shrink-0 mt-0.5" aria-hidden />
        )}
        {done
          ? "Card bill checked"
          : rows.length === 1
            ? "Did this pay your credit card bill?"
            : "Did any of these pay your credit card bill?"}
      </h3>

      {rows.map(({ row, payment, result }, i) => (
        <div
          key={row.id}
          style={{
            marginTop: "10px",
            paddingTop: i ? "10px" : 0,
            borderTop: i ? "1px solid var(--border-base)" : "none",
            fontSize: "12.5px",
            color: "var(--text-medium)",
          }}
        >
          <div id={`card-bill-text-${row.id}`}>
            <p className="wrap-anywhere" style={{ fontWeight: 600, color: "var(--text-primary)" }}>
              {day(row.date)} · {row.title} · {peso(row.amount)} from your {statementTypeLabel(row.type).toLowerCase()}
            </p>
            {!result && payment && (
              <p style={{ marginTop: "4px" }}>
                Your card statement shows a payment of {peso(payment.amount)} on {day(payment.date)}. If the card
                purchases it paid for are saved here too, this money is counted twice.
              </p>
            )}
          </div>
          {!result && (
            // Not `disabled` while working: that would drop keyboard focus.
            <div className="flex flex-wrap gap-2" style={{ marginTop: "10px" }}>
              <Button
                onClick={() => remove(row)}
                aria-disabled={removing !== null}
                aria-describedby={`card-bill-text-${row.id}`}
                className="bg-[#36B76B] text-white hover:bg-[#2da55e] aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              >
                {removing === row.id ? "Removing…" : "Remove from spending"}
              </Button>
              <Button
                variant="outline"
                onClick={() => keep(row)}
                aria-disabled={removing !== null}
                aria-describedby={`card-bill-text-${row.id}`}
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              >
                Keep
              </Button>
            </div>
          )}
          {/* Always here, as only text added to an existing status element is announced. */}
          <div role="status" id={`card-bill-${row.id}`} tabIndex={-1}>
            {result && <p style={{ marginTop: "4px" }}>{result}</p>}
          </div>
          {error?.id === row.id && (
            <p role="alert" style={{ marginTop: "8px", color: "#EF4444" }}>{error.message}</p>
          )}
        </div>
      ))}
    </section>
  );
}
