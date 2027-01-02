"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { useQueryClient, invalidateTransactions } from "@/hooks/useTransactions";
import CardBillQuestion from "@/components/dashboard/CardBillQuestion";
import DemoUploadNotice from "@/components/dashboard/DemoUploadNotice";
import StatementCheck, { RowMarks } from "@/components/dashboard/StatementCheck";
import UploadGuide from "@/components/dashboard/UploadGuide";
import { isCardPayment, MAX_CARD_PAYMENTS, mergeCardBills, type CardBill } from "@/lib/card-bills";
import { STATEMENT_TYPES, statementTypeLabel, type StatementType } from "@/lib/transactions";
import {
  analyzeCsv,
  detectFormats,
  hasRequiredColumns,
  parseAmountCell,
  readCsvRows,
  type ColumnRole,
  type CsvAnalysis,
  type CsvSettings,
  type DraftRow,
} from "@/lib/csv-import";
import { cutText, MAX_IMPORT_ROWS, MAX_STATEMENT_NAME_LENGTH, rowProblems, type RowProblem } from "@/lib/import-rows";
import { localToday, OFFLINE_MESSAGE, plural } from "@/lib/utils";
import type { BalanceCheck, ParsedTransaction, SkippedRow } from "@/services/pdf.service";

const SKIP_REASON: Record<SkippedRow["reason"], string> = {
  payment: "Paying a card bill moves money between your own accounts — the purchases already record the spending.",
  refund: "Refunds are money coming back, which Spendwise does not track.",
  incoming: "Money received. Spendwise tracks spending only.",
};

type UploadState = "idle" | "uploading" | "parsed" | "saving" | "saved" | "error";
type FileKind = "pdf" | "csv";

/** The name of one part of a file split by source, cut so that the source always fits. */
function nameWithSource(name: string, source: StatementType): string {
  const ending = ` — ${statementTypeLabel(source)}`;
  return cutText(name, MAX_STATEMENT_NAME_LENGTH - ending.length) + ending;
}

/** A row with what the statement reader noticed about it. */
type MarkedRow = DraftRow & Pick<ParsedTransaction, "balanceMismatch" | "mayBeTransfer">;

/** A review-table row. `id` keeps React keys stable when rows are deleted. */
type ReviewRow = MarkedRow & { id: number };

// A CSV is read in the browser; past this it is not a statement anyone edits by hand.
const MAX_CSV_BYTES = 5 * 1024 * 1024;

const ROLES: { role: ColumnRole; label: string }[] = [
  { role: "date", label: "Date" },
  { role: "description", label: "Description" },
  { role: "amount", label: "Amount spent" },
  { role: "moneyIn", label: "Money in (optional)" },
  { role: "source", label: "Spent from (optional)" },
];

function fileKind(f: File): FileKind | null {
  const name = f.name.toLowerCase();
  if (f.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (f.type === "text/csv" || name.endsWith(".csv")) return "csv";
  return null;
}

function pdfToDraft(tx: ParsedTransaction): MarkedRow {
  return {
    date: tx.date ?? "",
    title: tx.title,
    amount: tx.amount != null ? Math.abs(tx.amount).toFixed(2) : "",
    balanceMismatch: tx.balanceMismatch,
    mayBeTransfer: tx.mayBeTransfer,
    ...(tx.date ? {} : { note: "No date found on the statement for this row" }),
  };
}

function problemsFor(row: DraftRow): RowProblem[] {
  return rowProblems({ date: row.date, title: row.title, amount: parseAmountCell(row.amount) ?? NaN });
}

const cellStyle = (invalid: boolean): React.CSSProperties => ({
  width: "100%",
  padding: "5px 8px",
  fontSize: "12.5px",
  border: `1px solid ${invalid ? "#EF4444" : "var(--border-base)"}`,
  borderRadius: "6px",
  color: "var(--text-primary)",
  backgroundColor: "var(--surface)",
});

const fieldStyle: React.CSSProperties = {
  width: "100%",
  padding: "8px 12px",
  fontSize: "13px",
  border: "1px solid var(--border-base)",
  borderRadius: "8px",
  color: "var(--text-primary)",
  backgroundColor: "var(--surface)",
};

const labelStyle: React.CSSProperties = {
  fontSize: "12px",
  fontWeight: 500,
  color: "var(--text-medium)",
  display: "block",
  marginBottom: "6px",
};

interface Props {
  onClose: () => void;
  onSaved?: () => void;
}

export default function UploadPDFModal({ onClose, onSaved }: Props) {
  const { data: sessionData } = useSession();
  const router = useRouter();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<FileKind | null>(null);
  const [state, setState] = useState<UploadState>("idle");
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [errorMsg, setErrorMsg] = useState("");
  const [statementName, setStatementName] = useState("");
  const [statementType, setStatementType] = useState<StatementType>("wallet");
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const [balanceCheck, setBalanceCheck] = useState<BalanceCheck | null>(null);
  const [savedNote, setSavedNote] = useState("");
  const [cardBills, setCardBills] = useState<CardBill[]>([]);
  const [cardCheckFailed, setCardCheckFailed] = useState(false);
  const [csv, setCsv] = useState<CsvAnalysis | null>(null);
  const [editingColumns, setEditingColumns] = useState(false);

  const withIds = (drafts: MarkedRow[]): ReviewRow[] => drafts.map((r) => ({ ...r, id: nextId.current++ }));

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    // Clear the picker so choosing the same file again — say, after fixing it
    // in a spreadsheet — still fires a change. `f` is already held.
    e.target.value = "";
    const k = f ? fileKind(f) : null;
    setFile(f);
    setKind(k);
    setRows([]);
    setSkipped([]);
    setBalanceCheck(null);
    setCsv(null);
    setSavedNote("");
    setCardBills([]);
    setCardCheckFailed(false);
    setErrorMsg("");
    setState("idle");
    // The source belongs to a file. Carried over, the previous file's choice
    // files this one under the wrong account — and since the source is part of
    // the fingerprint, a re-import then slips past the duplicate check.
    setStatementType("wallet");
    if (f && !k) {
      setErrorMsg("Choose a PDF statement or a CSV file.");
      setState("error");
      return;
    }
    if (f) {
      setStatementName(
        k === "csv" ? cutText(f.name.replace(/\.csv$/i, ""), MAX_STATEMENT_NAME_LENGTH) : `Statement_${localToday()}`
      );
    }
  }

  /** Re-read the CSV with new settings. Replaces the rows, so edits are lost. */
  function applyCsv(analysis: CsvAnalysis) {
    const result = readCsvRows(analysis.data, analysis.settings);
    setCsv(analysis);
    setRows(withIds(result.rows));
    setSkipped(result.skipped);
  }

  function changeColumn(role: ColumnRole, value: string) {
    if (!csv) return;
    const columns = { ...csv.settings.columns, [role]: value === "" ? null : Number(value) };
    applyCsv({ ...csv, ...detectFormats(csv.data, columns) });
  }

  function changeSetting(patch: Partial<CsvSettings>) {
    if (!csv) return;
    applyCsv({ ...csv, settings: { ...csv.settings, ...patch } });
  }

  async function handleParse() {
    if (!file || !kind) return;
    setState("uploading");
    setErrorMsg("");
    try {
      if (kind === "csv") {
        if (file.size > MAX_CSV_BYTES) throw new Error("This CSV is larger than 5 MB. Split it into smaller files.");
        const analysis = analyzeCsv(await file.text());
        if (analysis.data.length === 0) throw new Error("This CSV has no rows to import.");
        if (analysis.data.length > MAX_IMPORT_ROWS) {
          throw new Error(
            `This CSV has ${analysis.data.length.toLocaleString()} rows. Import at most ${MAX_IMPORT_ROWS.toLocaleString()} at a time — split it into smaller files.`
          );
        }
        applyCsv(analysis);
        setEditingColumns(!hasRequiredColumns(analysis.settings.columns));
      } else {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/upload", { method: "POST", body: form }).catch(() => null);
        if (!res) throw new Error(OFFLINE_MESSAGE);
        // Past its time limit the host answers for the app, and not in JSON.
        const json = await res.json().catch(() => null);
        if (!json) {
          throw new Error("The server could not finish reading this file. Try a statement for a shorter period, or import a CSV instead.");
        }
        if (!res.ok) throw new Error(json.error ?? "Parse failed");
        setRows(withIds(((json.transactions ?? []) as ParsedTransaction[]).map(pdfToDraft)));
        setStatementType(json.statementType ?? "wallet");
        setSkipped(json.skipped ?? []);
        setBalanceCheck(json.balanceCheck ?? null);
      }
      setState("parsed");
    } catch (err) {
      setErrorMsg((err as Error).message);
      setState("error");
    }
  }

  function updateRow(id: number, patch: Partial<DraftRow>) {
    // Once edited by hand, the "couldn't read" hint no longer describes the row,
    // nor the balance mark its amount.
    const cleared = { note: undefined, ...("amount" in patch ? { balanceMismatch: undefined } : {}) };
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch, ...cleared } : r)));
  }

  function removeRow(id: number) {
    setRows((prev) => prev.filter((r) => r.id !== id));
  }

  function addRow() {
    setRows((prev) => [...prev, ...withIds([{ date: localToday(), title: "", amount: "" }])]);
  }

  const invalidCount = rows.filter((r) => problemsFor(r).length > 0).length;
  // Saved with a card statement, so that the same payment can be found on a
  // wallet or bank statement. One without a date cannot be compared.
  const cardPayments =
    statementType === "credit_card"
      ? skipped.filter((r) => r.reason === "payment" && isCardPayment(r)).slice(0, MAX_CARD_PAYMENTS)
      : [];
  const canSave = (rows.length > 0 || cardPayments.length > 0) && invalidCount === 0;

  async function handleSave() {
    if (!sessionData?.user?.id) return;
    if (!canSave) return;

    setState("saving");
    setErrorMsg("");

    // A statement has one source, so a CSV whose rows name different sources
    // (an exported file, typically) is saved as one statement per source.
    // Keeping each row's own source is what lets a re-imported export match
    // its fingerprints and come back as duplicates instead of double-counting.
    const groups = new Map<StatementType, ReviewRow[]>();
    for (const r of rows) {
      const source = r.source ?? statementType;
      groups.set(source, [...(groups.get(source) ?? []), r]);
    }
    if (rows.length === 0) groups.set(statementType, []);

    let inserted = 0;
    let duplicates = 0;
    const bills: CardBill[] = [];
    let checkFailed = false;
    try {
      for (const [source, group] of groups) {
        const res = await fetch("/api/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transactions: group.map((r) => ({
              date: r.date,
              title: r.title.trim(),
              amount: Math.abs(parseAmountCell(r.amount) ?? 0),
            })),
            transaction_name:
              groups.size > 1
                ? nameWithSource(statementName.trim() || "Import", source)
                : statementName || undefined,
            statement_type: source,
            ...(source === "credit_card" && {
              card_payments: cardPayments.map(({ date, amount }) => ({ date, amount })),
            }),
          }),
        }).catch(() => null);
        if (!res) throw new Error(OFFLINE_MESSAGE);
        const json = await res.json();
        // Groups already sent are saved; retrying is safe because they come
        // back as duplicates.
        if (!res.ok) throw new Error(json.error ?? "Save failed");
        inserted += json.transaction?.inserted ?? group.length;
        duplicates += json.transaction?.duplicates ?? 0;
        if (json.card_bills) bills.push(...json.card_bills);
        // Without rows the payments were all there was to save, and they may not be.
        else if (group.length === 0) throw new Error("The card payments could not be saved. Please try again.");
        else checkFailed = true;
      }
      setCardBills(mergeCardBills(bills));
      setCardCheckFailed(checkFailed);
      const parts = [rows.length > 0 ? `${inserted} saved` : `${plural(cardPayments.length, "card payment")} saved`];
      if (duplicates > 0) parts.push(`${duplicates} already imported`);
      setSavedNote(parts.join(" · "));
      setState("saved");
      await invalidateTransactions(queryClient, sessionData.user.id);
      router.refresh(); // keep the analytics server component in sync
      onSaved?.();
    } catch (err) {
      // Stay in review so the rows can be fixed and saved again.
      const saved = inserted > 0 ? ` (${inserted} row${inserted === 1 ? "" : "s"} were saved before this.)` : "";
      setErrorMsg((err as Error).message + saved);
      setState("parsed");
      if (inserted > 0) await invalidateTransactions(queryClient, sessionData.user.id);
    }
  }

  async function refreshAfterRemoval() {
    await invalidateTransactions(queryClient, sessionData?.user?.id);
    router.refresh();
  }

  const isLoading = state === "uploading" || state === "saving";
  const inReview = state === "parsed" || state === "saving" || state === "saved";
  const locked = state === "saving" || state === "saved";
  const needsColumns = kind === "csv" && csv !== null && !hasRequiredColumns(csv.settings.columns);
  // A file with its own Spent From column (an export, say) gets a per-row picker.
  const perRowSource = kind === "csv" && csv?.settings.columns.source != null;
  // On a phone the description goes below the date and the amount.
  const grid = `grid gap-2 px-3 grid-cols-[1fr_100px_24px] ${
    perRowSource ? "sm:grid-cols-[128px_1fr_118px_92px_24px]" : "sm:grid-cols-[136px_1fr_100px_24px]"
  }`;
  const ownLineOnPhone = "max-sm:order-last max-sm:col-span-full";
  // A text-less or unrecognised file reads "successfully" into nothing.
  const foundNothing = state === "parsed" && !needsColumns && rows.length === 0 && skipped.length === 0;
  // Show the guide while choosing a file and whenever a file didn't work out;
  // once rows are listed it only pushes them below the fold.
  const showGuide = (state === "idle" && rows.length === 0) || state === "error" || foundNothing;

  const columnSample = (col: number) => {
    const value = csv?.data.find((r) => (r[col] ?? "").trim())?.[col]?.trim() ?? "";
    return value.length > 24 ? `${value.slice(0, 24)}…` : value;
  };

  // Portalled to <body>: an ancestor with a transform (DashboardHeader's
  // fade-in animation) turns `position: fixed` into position-within-that-box,
  // which pinned the modal inside the header with the chart drawn over it.
  return createPortal(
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
          width: "min(640px, calc(100vw - 32px))",
          maxHeight: "85vh",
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
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
            </div>
            <div>
              <p style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-primary)" }}>Upload Bank Statement</p>
              <p style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>PDF or CSV — check and edit every row before saving</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            style={{ color: "var(--text-tertiary)", background: "none", border: "none", cursor: "pointer", padding: "4px" }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {state === "saved" && cardBills.length > 0 && (
            <CardBillQuestion bills={cardBills} onRemoved={refreshAfterRemoval} />
          )}

          {/* Demo visitors are strangers on the public internet — say plainly
              that this is a throwaway sandbox before they reach for a real
              bank statement. Renders null for everyone else. */}
          <DemoUploadNotice />

          {/* Drop zone */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault(); // Space would scroll the window
              fileRef.current?.click();
            }}
            className="flex flex-col items-center justify-center cursor-pointer transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#36B76B]"
            style={{
              border: `2px dashed ${file && kind ? "#36B76B" : "var(--border-base)"}`,
              borderRadius: "12px",
              padding: inReview ? "14px 16px" : "32px 16px",
              backgroundColor: file && kind ? "rgba(54,183,107,0.04)" : "var(--surface-subtle)",
              marginBottom: "20px",
            }}
          >
            {!inReview && (
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke={file && kind ? "#36B76B" : "#9CA3AF"} strokeWidth="1.5" style={{ marginBottom: "10px" }}>
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            )}
            {file ? (
              <p className="wrap-anywhere" style={{ fontSize: "14px", fontWeight: 500, color: kind ? "#36B76B" : "var(--text-medium)" }}>
                {file.name}
                {inReview && (
                  <span style={{ fontSize: "12px", fontWeight: 400, color: "var(--text-tertiary)" }}> · choose another file</span>
                )}
              </p>
            ) : (
              <>
                <p style={{ fontSize: "14px", fontWeight: 500, color: "var(--text-medium)" }}>Click to select a PDF or CSV</p>
                <p style={{ fontSize: "12px", color: "var(--text-tertiary)", marginTop: "4px" }}>
                  A bank statement PDF, or a CSV you made or exported
                </p>
              </>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.csv,application/pdf,text/csv"
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

          {foundNothing && (
            <p style={{ fontSize: "13px", color: "#EF4444", marginBottom: "12px" }}>
              No transactions found in this file. Check it against the list below, or add rows by hand.
            </p>
          )}

          {showGuide && <UploadGuide />}

          {/* Statement name */}
          {inReview && (
            <div style={{ marginBottom: "16px" }}>
              <label htmlFor="statement-name" style={labelStyle}>Statement Name</label>
              <input
                id="statement-name"
                value={statementName}
                onChange={(e) => setStatementName(e.target.value)}
                maxLength={MAX_STATEMENT_NAME_LENGTH}
                disabled={locked}
                style={fieldStyle}
              />
            </div>
          )}

          {/* Spending source. Detection is a guess — Maya issues both wallet
              and credit-card statements under near-identical headers — and a
              wrong guess files the spending under the wrong account with no
              way to correct it after saving. A CSV carries no source at all. */}
          {inReview && (
            <div style={{ marginBottom: "16px" }}>
              <label htmlFor="statement-source" style={labelStyle}>Spent From</label>
              <select
                id="statement-source"
                value={statementType}
                onChange={(e) => setStatementType(e.target.value as StatementType)}
                disabled={locked}
                style={fieldStyle}
              >
                {STATEMENT_TYPES.map((t) => (
                  <option key={t} value={t}>{statementTypeLabel(t)}</option>
                ))}
              </select>
              <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "5px" }}>
                {perRowSource
                  ? "Used for rows whose own Spent From is blank or not recognised."
                  : kind === "csv"
                    ? "Where this money came from — applies to every row in the file."
                    : "Detected from the PDF — change it if this is wrong."}
              </p>
            </div>
          )}

          {/* CSV column mapping. Collapsed to a summary when the headers were
              recognised; open when the user has to say which column is which. */}
          {inReview && kind === "csv" && csv && (
            <div
              style={{
                marginBottom: "16px",
                padding: "10px 12px",
                borderRadius: "8px",
                border: `1px solid ${needsColumns ? "#F4A13A" : "var(--border-base)"}`,
                backgroundColor: "var(--surface-subtle)",
              }}
            >
              <div className="flex items-center justify-between" style={{ marginBottom: "6px" }}>
                <p style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)" }}>Columns</p>
                {!needsColumns && !locked && (
                  <button
                    onClick={() => setEditingColumns((v) => !v)}
                    style={{ fontSize: "12px", fontWeight: 500, color: "#36B76B", background: "none", border: "none", cursor: "pointer" }}
                  >
                    {editingColumns ? "Done" : "Change"}
                  </button>
                )}
              </div>

              {needsColumns && (
                <p style={{ fontSize: "12px", color: "var(--text-medium)", marginBottom: "8px" }}>
                  We couldn&rsquo;t tell which columns are which. Pick the date, description and amount columns.
                </p>
              )}

              {editingColumns || needsColumns ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2">
                    {ROLES.map(({ role, label }) => (
                      <div key={role}>
                        <label htmlFor={`csv-col-${role}`} style={{ ...labelStyle, fontSize: "11px", marginBottom: "3px" }}>
                          {label}
                        </label>
                        <select
                          id={`csv-col-${role}`}
                          value={csv.settings.columns[role] ?? ""}
                          onChange={(e) => changeColumn(role, e.target.value)}
                          style={{ ...fieldStyle, padding: "6px 8px", fontSize: "12px" }}
                        >
                          <option value="">{role === "moneyIn" ? "None" : "Choose a column…"}</option>
                          {csv.headers.map((h, i) => {
                            const sample = columnSample(i);
                            return (
                              <option key={i} value={i}>
                                {h}{sample && sample !== h ? ` — e.g. ${sample}` : ""}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    ))}
                  </div>
                  <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "6px" }}>
                    Changing a column re-reads the file and replaces any edits below.
                  </p>
                </>
              ) : (
                <p style={{ fontSize: "12px", color: "var(--text-medium)" }}>
                  {ROLES.filter(({ role }) => csv.settings.columns[role] !== null)
                    .map(({ role, label }) => `${label.replace(" (optional)", "")}: “${csv.headers[csv.settings.columns[role]!]}”`)
                    .join(" · ")}
                </p>
              )}

              {!needsColumns && csv.dateAmbiguous && (
                <div className="flex flex-wrap items-center gap-2" style={{ marginTop: "8px" }}>
                  <label htmlFor="csv-date-order" style={{ fontSize: "12px", color: "var(--text-medium)" }}>
                    Dates like 04/02/2026 mean
                  </label>
                  <select
                    id="csv-date-order"
                    value={csv.settings.dateOrder}
                    onChange={(e) => changeSetting({ dateOrder: e.target.value as CsvSettings["dateOrder"] })}
                    disabled={locked}
                    style={{ ...fieldStyle, width: "auto", padding: "4px 8px", fontSize: "12px" }}
                  >
                    <option value="mdy">April 2 (month first)</option>
                    <option value="dmy">4 February (day first)</option>
                  </select>
                </div>
              )}

              {!needsColumns && csv.signMixed && (
                <div style={{ marginTop: "8px" }}>
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="csv-sign" style={{ fontSize: "12px", color: "var(--text-medium)" }}>
                      Spending is shown as
                    </label>
                    <select
                      id="csv-sign"
                      value={csv.settings.spendingSign}
                      onChange={(e) => changeSetting({ spendingSign: e.target.value as CsvSettings["spendingSign"] })}
                      disabled={locked}
                      style={{ ...fieldStyle, width: "auto", padding: "4px 8px", fontSize: "12px" }}
                    >
                      <option value="negative">negative amounts (−245.00)</option>
                      <option value="positive">positive amounts (245.00)</option>
                    </select>
                  </div>
                  <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "4px" }}>
                    This file has both. The other sign is treated as money received and left out.
                  </p>
                </div>
              )}
            </div>
          )}

          {inReview && balanceCheck && balanceCheck.rows > 0 && (
            <StatementCheck
              check={balanceCheck}
              marked={[...rows, ...skipped].filter((r) => r.balanceMismatch).length}
              // Saved rows can no longer be removed here.
              transfers={state === "saved" ? 0 : rows.filter((r) => r.mayBeTransfer).length}
            />
          )}

          {/* Rows that moved money but are not spending. Shown so a missing
              row never reads as a parser failure. */}
          {inReview && skipped.length > 0 && (
            <div
              style={{
                marginBottom: "16px",
                padding: "10px 12px",
                borderRadius: "8px",
                border: "1px solid var(--border-base)",
                backgroundColor: "var(--surface-subtle)",
              }}
            >
              <p style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "4px" }}>
                {skipped.length} row{skipped.length === 1 ? "" : "s"} not counted as spending
              </p>
              {[...new Set(skipped.map((r) => r.reason))].map((reason) => (
                <p key={reason} style={{ fontSize: "11px", color: "var(--text-tertiary)", marginBottom: "6px" }}>
                  {SKIP_REASON[reason]}
                </p>
              ))}
              {skipped.map((row, i) => (
                <p key={i} style={{ fontSize: "11.5px", color: "var(--text-medium)" }}>
                  {row.date ?? "—"} · {row.title} · ₱{row.amount.toLocaleString("en-PH", { minimumFractionDigits: 2 })} ({row.reason})
                  {row.balanceMismatch && <strong style={{ fontWeight: 600 }}> · Does not match the printed balance</strong>}
                </p>
              ))}
              {state !== "saved" && rows.length === 0 && cardPayments.length > 0 && (
                <p style={{ fontSize: "12px", color: "var(--text-medium)", marginTop: "6px" }}>
                  Save this so Spendwise can spot the same payment on a wallet or bank statement. It will not count as spending.
                </p>
              )}
            </div>
          )}

          {/* Editable review table */}
          {inReview && !needsColumns && (
            <div>
              <div className="flex items-center justify-between" style={{ marginBottom: "8px" }}>
                <p style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)" }}>
                  {rows.length} transaction{rows.length !== 1 ? "s" : ""} found
                  {invalidCount > 0 && (
                    <span style={{ color: "#EF4444", fontWeight: 500 }}> · {invalidCount} need{invalidCount === 1 ? "s" : ""} fixing</span>
                  )}
                </p>
                {!locked && (
                  <button
                    onClick={addRow}
                    style={{ fontSize: "12px", fontWeight: 500, color: "#36B76B", background: "none", border: "none", cursor: "pointer" }}
                  >
                    + Add row
                  </button>
                )}
              </div>

              {rows.length > 0 && (
                <div
                  style={{
                    border: "1px solid var(--border-base)",
                    borderRadius: "10px",
                    overflow: "hidden",
                    maxHeight: "320px",
                    overflowY: "auto",
                  }}
                >
                  <div
                    className={`${grid} py-2 sticky top-0`}
                    style={{
                      fontSize: "11px",
                      fontWeight: 600,
                      color: "var(--text-tertiary)",
                      backgroundColor: "var(--surface-subtle)",
                      borderBottom: "1px solid var(--border-base)",
                      zIndex: 1,
                    }}
                  >
                    <span>Date</span>
                    <span className="max-sm:hidden">Description</span>
                    {perRowSource && <span className="max-sm:hidden">Spent From</span>}
                    <span style={{ textAlign: "right" }}>Amount (₱)</span>
                    <span />
                  </div>

                  {rows.map((row, i) => {
                    const problems = problemsFor(row);
                    return (
                      <div
                        key={row.id}
                        style={{ borderBottom: i < rows.length - 1 ? "1px solid var(--border-base)" : "none" }}
                      >
                        <div className={`${grid} items-center py-1.5`}>
                          <input
                            id={`tx-date-${i}`}
                            type="date"
                            value={row.date}
                            onChange={(e) => updateRow(row.id, { date: e.target.value })}
                            disabled={locked}
                            aria-label={`Date for transaction ${i + 1}`}
                            aria-invalid={problems.includes("date")}
                            style={cellStyle(problems.includes("date"))}
                          />
                          <input
                            id={`tx-title-${i}`}
                            value={row.title}
                            onChange={(e) => updateRow(row.id, { title: e.target.value })}
                            disabled={locked}
                            placeholder="Description"
                            aria-label={`Description for transaction ${i + 1}`}
                            aria-invalid={problems.includes("title")}
                            className={ownLineOnPhone}
                            style={cellStyle(problems.includes("title"))}
                          />
                          {perRowSource && (
                            <select
                              id={`tx-source-${i}`}
                              value={row.source ?? ""}
                              onChange={(e) =>
                                updateRow(row.id, { source: (e.target.value || null) as StatementType | null })
                              }
                              disabled={locked}
                              aria-label={`Spent from for transaction ${i + 1}`}
                              className={ownLineOnPhone}
                              style={{ ...cellStyle(false), padding: "5px 4px" }}
                            >
                              <option value="">{statementTypeLabel(statementType)} (default)</option>
                              {STATEMENT_TYPES.map((t) => (
                                <option key={t} value={t}>{statementTypeLabel(t)}</option>
                              ))}
                            </select>
                          )}
                          <input
                            id={`tx-amount-${i}`}
                            value={row.amount}
                            inputMode="decimal"
                            onChange={(e) => updateRow(row.id, { amount: e.target.value })}
                            onBlur={(e) => {
                              const n = parseAmountCell(e.target.value);
                              if (n !== null && n > 0 && n.toFixed(2) !== row.amount) updateRow(row.id, { amount: n.toFixed(2) });
                            }}
                            disabled={locked}
                            placeholder="0.00"
                            aria-label={`Amount for transaction ${i + 1}`}
                            aria-invalid={problems.includes("amount")}
                            aria-describedby={row.balanceMismatch || row.mayBeTransfer ? `tx-marks-${row.id}` : undefined}
                            style={{ ...cellStyle(problems.includes("amount")), textAlign: "right" }}
                          />
                          {!locked ? (
                            <button
                              onClick={() => removeRow(row.id)}
                              aria-label={`Remove transaction ${i + 1}`}
                              title="Remove row"
                              className="flex items-center justify-center"
                              style={{ color: "var(--text-tertiary)", background: "none", border: "none", cursor: "pointer", padding: "2px" }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                              </svg>
                            </button>
                          ) : <span />}
                        </div>
                        {row.note && (
                          <p className="px-3 pb-1.5" style={{ fontSize: "11px", color: "#EF4444", marginTop: "-2px" }}>
                            {row.note}
                          </p>
                        )}
                        <RowMarks id={`tx-marks-${row.id}`} balanceMismatch={row.balanceMismatch} mayBeTransfer={row.mayBeTransfer} />
                      </div>
                    );
                  })}
                </div>
              )}

              {invalidCount > 0 && (
                <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "6px" }}>
                  Each row needs a date, a description and an amount above zero. Fix the red cells or remove the row.
                </p>
              )}
            </div>
          )}

        </div>

        {/* Footer */}
        <div
          className="flex flex-wrap items-center justify-end gap-3 px-6 py-4 shrink-0"
          style={{ borderTop: "1px solid var(--border-base)" }}
        >
          {/* Status lives in the footer so it is never scrolled out of view
              below a long review table. On a phone, a message that does not
              fit beside the buttons goes above them. */}
          <div className="flex-auto min-w-0" role="status">
            {errorMsg && <p style={{ fontSize: "13px", color: "#EF4444" }}>{errorMsg}</p>}
            {state === "saved" && (
              <p className="flex items-center gap-2" style={{ fontSize: "13px", fontWeight: 500, color: "#36B76B" }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                {savedNote || "Statement saved successfully!"}
              </p>
            )}
            {state === "saved" && cardCheckFailed && (
              <p style={{ fontSize: "12px", color: "var(--text-medium)", marginTop: "4px" }}>
                Card bills could not be checked. Import this file again to try once more.
              </p>
            )}
          </div>

          <div className="flex items-center gap-3 ml-auto">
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
              {state === "saved" ? "Close" : "Cancel"}
            </button>

            {!inReview && (
              <button
                onClick={handleParse}
                disabled={!file || !kind || isLoading}
                style={{
                  padding: "8px 18px",
                  fontSize: "13px",
                  fontWeight: 500,
                  color: "#FFFFFF",
                  backgroundColor: !file || !kind || isLoading ? "#9CA3AF" : "#36B76B",
                  border: "none",
                  borderRadius: "8px",
                  cursor: !file || !kind || isLoading ? "not-allowed" : "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                {state === "uploading" ? (
                  <>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ animation: "spin 1s linear infinite" }}>
                      <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
                    </svg>
                    {kind === "csv" ? "Reading…" : "Parsing…"}
                  </>
                ) : kind === "csv" ? "Read CSV" : kind === "pdf" ? "Parse PDF" : "Read file"}
              </button>
            )}

            {(state === "parsed" || state === "saving") && (
              <button
                onClick={handleSave}
                disabled={isLoading || !canSave}
                style={{
                  padding: "8px 18px",
                  fontSize: "13px",
                  fontWeight: 500,
                  color: "#FFFFFF",
                  backgroundColor: isLoading || !canSave ? "#9CA3AF" : "#36B76B",
                  border: "none",
                  borderRadius: "8px",
                  cursor: isLoading || !canSave ? "not-allowed" : "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                {state === "saving"
                  ? "Saving…"
                  : invalidCount > 0
                    ? `Fix ${invalidCount} row${invalidCount !== 1 ? "s" : ""} to save`
                    : rows.length === 0 && cardPayments.length > 0
                      ? `Save ${plural(cardPayments.length, "card payment")}`
                      : `Save ${rows.length} transaction${rows.length !== 1 ? "s" : ""}`}
              </button>
            )}
          </div>
        </div>
      </div>

      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>,
    document.body
  );
}
