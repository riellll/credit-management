"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, TriangleAlert } from "lucide-react";
import { useSession } from "@/lib/auth-client";
import { useQueryClient, invalidateTransactions } from "@/hooks/useTransactions";
import { MAX_TITLE_LENGTH } from "@/lib/import-rows";
import { alreadyHave, isEqualRow, saveManualRows, type ManualRow } from "@/lib/manual-transactions";
import { localToday, plural } from "@/lib/utils";
import AddAnywayButton from "./AddAnywayButton";

type TxType = "wallet" | "cash";

type Row = {
  date: string;
  description: string;
  amount: string;
  type: TxType;
  /** Set when the last save skipped this row: how many equal ones the user has. An edit clears it. */
  existing?: number;
};

/** "adding" is one skipped row being added anyway, and "saving" the whole form. */
type SaveState = "idle" | "saving" | "adding" | "done" | "error";

const toManualRow = (r: Row): ManualRow => ({
  date: r.date,
  description: r.description.trim(),
  amount: Number(r.amount),
  type: r.type,
});

const isBlank = (r: Row) => !r.description.trim() && !r.amount.trim();

const addAnywayId = (row: number) => `add-anyway-${row}`;

interface Props {
  onClose: () => void;
  onSaved?: () => void;
}

/** What a save did. The server skips a row the user already has, and `existing` is how many, for one row. */
function resultMessage({ added, skipped, existing }: { added: number; skipped: number; existing: number }): string {
  if (!skipped) return `${plural(added, "transaction")} added.`;
  const have = skipped > 1 ? "transactions" : existing > 1 ? `${existing} transactions` : "a transaction";
  const match = `you already have ${have} with the same date, amount and type.`;
  if (!added) return `Nothing was added: ${match}`;
  return `${plural(added, "transaction")} added. ${skipped} ${skipped === 1 ? "was" : "were"} skipped: ${match}`;
}

function emptyRow(): Row {
  return {
    date: localToday(),
    description: "",
    amount: "",
    type: "wallet",
  };
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  fontSize: "13px",
  border: "1px solid var(--border-base)",
  borderRadius: "8px",
  outline: "none",
  color: "var(--text-primary)",
  backgroundColor: "var(--surface)",
};

// Suppress the native dropdown arrow and draw our own chevron so the control
// lines up with the other fields in both light and dark themes.
const CHEVRON =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%239CA3AF' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'/></svg>";

const selectStyle: React.CSSProperties = {
  ...inputStyle,
  cursor: "pointer",
  appearance: "none",
  WebkitAppearance: "none",
  MozAppearance: "none",
  paddingRight: "30px",
  backgroundImage: `url("${CHEVRON}")`,
  backgroundRepeat: "no-repeat",
  backgroundPosition: "right 9px center",
};

export default function AddTransactionsModal({ onClose, onSaved }: Props) {
  const { data: sessionData } = useSession();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [state, setState] = useState<SaveState>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [result, setResult] = useState({ added: 0, skipped: 0, existing: 0 });
  // The row that "adding" is about.
  const [adding, setAdding] = useState<number | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  // Where the keyboard focus goes after a save: to this row's button, or to the result.
  const [focus, setFocus] = useState<{ row: number | null } | null>(null);

  // The button that was pressed is gone, or was disabled, and the focus with
  // it, unless the user has moved on.
  useEffect(() => {
    if (!focus || document.activeElement !== document.body) return;
    (focus.row === null ? statusRef.current : document.getElementById(addAnywayId(focus.row)))?.focus();
  }, [focus]);

  function updateRow(index: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch, existing: undefined } : r)));
    if (state !== "idle") setState("idle");
  }

  function addRow() {
    setRows((prev) => [...prev, emptyRow()]);
    setState("idle");
  }

  function removeRow(index: number) {
    setRows((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== index)));
    setState("idle");
  }

  const validRows = rows.filter(
    // Mirrors the server's rowProblems(): spending is a positive amount.
    (r) => r.date && r.description.trim() && r.amount.trim() && Number(r.amount) > 0 && Number(r.amount) < 1e9
  );
  const busy = state === "saving" || state === "adding";
  const canSave = validRows.length === rows.length && rows.length > 0 && !busy;
  // Saving a skipped row again would only skip it again. After a save the empty
  // row does not count either, but one that is filled in may not be saved yet:
  // "Add anyway" adds one row and leaves the others.
  const settled = state === "done" || state === "adding";
  const showSave = rows.some((r) => r.existing === undefined && !(settled && isBlank(r)));

  async function handleSave() {
    if (!canSave || !sessionData?.user?.id) return;
    setState("saving");
    setErrorMsg("");
    try {
      const results = await saveManualRows(rows.map(toManualRow), "Save failed");
      // Added rows leave the form, so saving again cannot send them twice.
      // Skipped ones stay, to show which they are and to be corrected.
      const skipped = rows.flatMap((r, i) => (results[i].added ? [] : [{ ...r, existing: results[i].existing }]));
      setRows(skipped.length > 0 ? skipped : [emptyRow()]);
      setResult({ added: rows.length - skipped.length, skipped: skipped.length, existing: skipped[0]?.existing ?? 0 });
      setState("done");
      setFocus({ row: null });
      onSaved?.();
    } catch (err) {
      setErrorMsg((err as Error).message);
      setState("error");
    } finally {
      refreshPages();
    }
  }

  /** Adds one skipped row although the user has equal ones. */
  async function handleAddAnyway(index: number) {
    const row = rows[index];
    if (busy || row.existing === undefined || !sessionData?.user?.id) return;
    setState("adding");
    setAdding(index);
    setErrorMsg("");
    try {
      const sent = toManualRow(row);
      const [{ added, existing }] = await saveManualRows([sent], "Save failed", row.existing);
      const left = rows
        .filter((_, i) => !(added && i === index))
        // Equal rows in the form say the new number too, as theirs is out of date.
        .map((r) => (r.existing !== undefined && isEqualRow(toManualRow(r), sent) ? { ...r, existing } : r));
      setRows(left.length > 0 ? left : [emptyRow()]);
      setResult({ added: added ? 1 : 0, skipped: added ? 0 : 1, existing });
      setState("done");
      setFocus({ row: added ? null : index });
      onSaved?.();
    } catch (err) {
      setErrorMsg((err as Error).message);
      setState("error");
      setFocus({ row: index });
    } finally {
      setAdding(null);
      refreshPages();
    }
  }

  /** Whatever the answer was: a request that failed may still have saved rows. */
  function refreshPages() {
    void invalidateTransactions(queryClient, sessionData?.user?.id);
    router.refresh(); // keep the analytics server component in sync
  }

  return (
    /* Backdrop */
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ backgroundColor: "rgba(0,0,0,0.4)" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {/* Modal */}
      <div
        className="relative flex flex-col"
        style={{
          width: "640px",
          maxHeight: "84vh",
          backgroundColor: "var(--surface)",
          borderRadius: "16px",
          boxShadow: "0 24px 64px rgba(0,0,0,0.18)",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-6 py-5 shrink-0"
          style={{ borderBottom: "1px solid var(--border-base)" }}
        >
          <div className="flex items-center gap-3">
            <div
              className="flex items-center justify-center"
              style={{ width: "36px", height: "36px", borderRadius: "10px", backgroundColor: "rgba(54,183,107,0.1)" }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#36B76B" strokeWidth="2">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </div>
            <div>
              <p style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-primary)" }}>Add Transactions Manually</p>
              <p style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>Cash &amp; debit expenses — grouped by date</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close window"
            style={{ color: "var(--text-tertiary)", background: "none", border: "none", cursor: "pointer", padding: "4px" }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {/* Column labels */}
          <div
            className="flex items-center gap-2 px-1 mb-2"
            style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em" }}
          >
            <span style={{ width: "130px" }}>Date</span>
            <span style={{ flex: 1 }}>Description</span>
            <span style={{ width: "110px" }}>Amount</span>
            <span style={{ width: "120px" }}>Type</span>
            <span style={{ width: "28px" }} />
          </div>

          {/* Rows. Locked while saving, as the result says what happens to each. */}
          <fieldset disabled={busy} className="flex flex-col gap-2 min-w-0">
            {rows.map((row, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    aria-label={`Date, row ${i + 1}`}
                    value={row.date}
                    onChange={(e) => updateRow(i, { date: e.target.value })}
                    style={{ ...inputStyle, width: "130px" }}
                  />
                  <input
                    type="text"
                    aria-label={`Description, row ${i + 1}`}
                    placeholder="e.g. Groceries"
                    value={row.description}
                    maxLength={MAX_TITLE_LENGTH}
                    onChange={(e) => updateRow(i, { description: e.target.value })}
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <input
                    type="number"
                    aria-label={`Amount, row ${i + 1}`}
                    step="0.01"
                    placeholder="0.00"
                    value={row.amount}
                    onChange={(e) => updateRow(i, { amount: e.target.value })}
                    style={{ ...inputStyle, width: "110px" }}
                  />
                  <select
                    aria-label={`Type, row ${i + 1}`}
                    value={row.type}
                    onChange={(e) => updateRow(i, { type: e.target.value as TxType })}
                    style={{ ...selectStyle, width: "120px" }}
                  >
                    <option value="wallet">Wallet</option>
                    <option value="cash">Cash</option>
                  </select>
                  <button
                    onClick={() => removeRow(i)}
                    disabled={rows.length === 1}
                    title="Remove row"
                    style={{
                      width: "28px",
                      height: "28px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      border: "1px solid var(--border-base)",
                      borderRadius: "8px",
                      background: "none",
                      color: rows.length === 1 ? "var(--text-tertiary)" : "#EF4444",
                      cursor: rows.length === 1 ? "not-allowed" : "pointer",
                      opacity: rows.length === 1 ? 0.4 : 1,
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                  </button>
                </div>
                {row.existing !== undefined && (
                  <div className="flex items-center gap-3 px-1 pb-1.5">
                    <div className="flex items-start gap-1.5 flex-1 min-w-0" style={{ fontSize: "12px", lineHeight: 1.5, color: "var(--text-primary)" }}>
                      <TriangleAlert size={14} color="#F4A13A" aria-hidden="true" className="shrink-0 mt-0.5" />
                      <p id={`${addAnywayId(i)}-why`}>
                        <span style={{ fontWeight: 600 }}>Not added.</span> {alreadyHave(toManualRow(row), row.existing)}
                      </p>
                    </div>
                    <AddAnywayButton
                      id={addAnywayId(i)}
                      describedBy={`${addAnywayId(i)}-why`}
                      adding={adding === i}
                      onClick={() => handleAddAnyway(i)}
                    />
                  </div>
                )}
              </div>
            ))}
          </fieldset>

          {/* Add row */}
          <button
            onClick={addRow}
            disabled={busy}
            className="flex items-center gap-2 mt-3"
            style={{
              fontSize: "13px",
              fontWeight: 500,
              color: "#36B76B",
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: "4px 2px",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add another transaction
          </button>
        </div>

        {/* What the last save did. Outside the scrolling rows, so a long form
            never hides it. */}
        <div className={state === "error" || state === "done" ? "px-6 pt-2 pb-4 shrink-0" : undefined}>
          {state === "error" && (
            <p role="alert" style={{ fontSize: "13px", color: "#EF4444" }}>{errorMsg}</p>
          )}

          {/* Always rendered: screen readers only announce text added to a
              status element that was already there. */}
          <div role="status" ref={statusRef} tabIndex={-1} className="rounded-sm outline-offset-4">
            {state === "done" && (
              <div className="flex items-start gap-2" style={{ fontSize: "13px", lineHeight: 1.5, color: "var(--text-primary)" }}>
                {result.added > 0 ? (
                  <Check size={16} color="#36B76B" strokeWidth={2.5} aria-hidden="true" className="shrink-0 mt-0.5" />
                ) : (
                  <TriangleAlert size={16} color="#F4A13A" aria-hidden="true" className="shrink-0 mt-0.5" />
                )}
                <p>{resultMessage(result)}</p>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between gap-3 px-6 py-4 shrink-0"
          style={{ borderTop: "1px solid var(--border-base)" }}
        >
          <span style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>
            {rows.length} transaction{rows.length !== 1 ? "s" : ""}
          </span>
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              style={{
                padding: "8px 18px",
                fontSize: "13px",
                fontWeight: 500,
                color: "var(--text-secondary)",
                background: "none",
                border: "1px solid var(--border-base)",
                borderRadius: "8px",
                cursor: "pointer",
              }}
            >
              {showSave ? "Cancel" : "Close"}
            </button>
            {showSave && (
              <button
                onClick={handleSave}
                disabled={!canSave}
                style={{
                  padding: "8px 18px",
                  fontSize: "13px",
                  fontWeight: 500,
                  color: "#FFFFFF",
                  backgroundColor: !canSave ? "#9CA3AF" : "#36B76B",
                  border: "none",
                  borderRadius: "8px",
                  cursor: !canSave ? "not-allowed" : "pointer",
                }}
              >
                {state === "saving" ? "Saving…" : `Save ${rows.length} transaction${rows.length !== 1 ? "s" : ""}`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
