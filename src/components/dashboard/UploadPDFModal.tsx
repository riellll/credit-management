"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { useQueryClient, invalidateTransactions } from "@/hooks/useTransactions";
import DemoUploadNotice from "@/components/dashboard/DemoUploadNotice";
import { STATEMENT_TYPES, statementTypeLabel, type StatementType } from "@/lib/transactions";
import { todayLocalISO } from "@/lib/utils";

type ParsedTx = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
};

type SkippedRow = {
  date: string | null;
  title: string;
  amount: number;
  reason: "payment" | "refund" | "incoming";
};

const SKIP_REASON: Record<SkippedRow["reason"], string> = {
  payment: "Paying a card bill moves money between your own accounts — the purchases already record the spending.",
  refund: "Refunds are money coming back, which Spendwise does not track.",
  incoming: "Money received. Spendwise tracks spending only.",
};

type UploadState = "idle" | "uploading" | "parsed" | "saving" | "saved" | "error";

interface Props {
  onClose: () => void;
  onSaved?: () => void;
}

export default function UploadPDFModal({ onClose, onSaved }: Props) {
  const { data: sessionData } = useSession();
  const router = useRouter();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<UploadState>("idle");
  const [transactions, setTransactions] = useState<ParsedTx[]>([]);
  const [errorMsg, setErrorMsg] = useState("");
  const [statementName, setStatementName] = useState("");
  const [statementType, setStatementType] = useState<StatementType>("wallet");
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const [savedNote, setSavedNote] = useState("");

  /**
   * Rename a parsed row before saving.
   *
   * Maya wallet statements label every bill `Paid bill — Pay with PayMaya
   * Wallet Bills Pay`, whatever the biller was, so without this the analytics
   * page files all of them under "Other". Categories are derived from the
   * title, so renaming one to "Meralco" is what puts it in Utilities.
   */
  function renameTransaction(index: number, title: string) {
    setTransactions((prev) => prev.map((tx, i) => (i === index ? { ...tx, title } : tx)));
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    setState("idle");
    setTransactions([]);
    setSkipped([]);
    setSavedNote("");
    if (f) setStatementName(`Statement_${todayLocalISO()}`);
  }

  async function handleParse() {
    if (!file) return;
    setState("uploading");
    setErrorMsg("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: form });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Parse failed");
      setTransactions(json.transactions ?? []);
      setStatementType(json.statementType ?? "wallet");
      setSkipped(json.skipped ?? []);
      setState("parsed");
    } catch (err) {
      setErrorMsg((err as Error).message);
      setState("error");
    }
  }

  async function handleSave() {
    if (!sessionData?.user?.id) return;
    if (!transactions.length) return;

    setState("saving");
    setErrorMsg("");
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactions,
          transaction_name: statementName || undefined,
          statement_type: statementType,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Save failed");
      const duplicates = json.transaction?.duplicates ?? 0;
      const parts = [`${json.transaction?.inserted ?? transactions.length} saved`];
      if (duplicates > 0) parts.push(`${duplicates} already imported`);
      setSavedNote(parts.join(" · "));
      setState("saved");
      await invalidateTransactions(queryClient, sessionData.user.id);
      router.refresh(); // keep the analytics server component in sync
      onSaved?.();
    } catch (err) {
      setErrorMsg((err as Error).message);
      setState("error");
    }
  }

  const isLoading = state === "uploading" || state === "saving";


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
          width: "560px",
          maxHeight: "80vh",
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
              <p style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>PDF format — transactions will be parsed automatically</p>
            </div>
          </div>
          <button
            onClick={onClose}
            style={{ color: "var(--text-tertiary)", background: "none", border: "none", cursor: "pointer", padding: "4px" }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {/* Demo visitors are strangers on the public internet — say plainly
              that this is a throwaway sandbox before they reach for a real
              bank statement. Renders null for everyone else. */}
          <DemoUploadNotice />

          {/* Drop zone */}
          <div
            onClick={() => fileRef.current?.click()}
            className="flex flex-col items-center justify-center cursor-pointer transition-all"
            style={{
              border: `2px dashed ${file ? "#36B76B" : "var(--border-base)"}`,
              borderRadius: "12px",
              padding: "32px 16px",
              backgroundColor: file ? "rgba(54,183,107,0.04)" : "var(--surface-subtle)",
              marginBottom: "20px",
            }}
          >
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke={file ? "#36B76B" : "#9CA3AF"} strokeWidth="1.5" style={{ marginBottom: "10px" }}>
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            {file ? (
              <p style={{ fontSize: "14px", fontWeight: 500, color: "#36B76B" }}>{file.name}</p>
            ) : (
              <>
                <p style={{ fontSize: "14px", fontWeight: 500, color: "var(--text-medium)" }}>Click to select a PDF</p>
                <p style={{ fontSize: "12px", color: "var(--text-tertiary)", marginTop: "4px" }}>Bank statement in PDF format</p>
              </>
            )}
            <input ref={fileRef} type="file" accept=".pdf" className="hidden" onChange={handleFileChange} />
          </div>

          {/* Statement name (shown after parse) */}
          {state === "parsed" && (
            <div style={{ marginBottom: "16px" }}>
              <label style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)", display: "block", marginBottom: "6px" }}>
                Statement Name
              </label>
              <input
                value={statementName}
                onChange={(e) => setStatementName(e.target.value)}
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  fontSize: "13px",
                  border: "1px solid var(--border-base)",
                  borderRadius: "8px",
                  outline: "none",
                  color: "var(--text-primary)",
                  backgroundColor: "var(--surface)",
                }}
              />
            </div>
          )}

          {/* Spending source. Detection is a guess — Maya issues both wallet
              and credit-card statements under near-identical headers — and a
              wrong guess files the spending under the wrong account with no
              way to correct it after saving. */}
          {state === "parsed" && (
            <div style={{ marginBottom: "16px" }}>
              <label
                htmlFor="statement-source"
                style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)", display: "block", marginBottom: "6px" }}
              >
                Spent From
              </label>
              <select
                id="statement-source"
                value={statementType}
                onChange={(e) => setStatementType(e.target.value as StatementType)}
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  fontSize: "13px",
                  border: "1px solid var(--border-base)",
                  borderRadius: "8px",
                  outline: "none",
                  color: "var(--text-primary)",
                  backgroundColor: "var(--surface)",
                }}
              >
                {STATEMENT_TYPES.map((t) => (
                  <option key={t} value={t}>{statementTypeLabel(t)}</option>
                ))}
              </select>
              <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "5px" }}>
                Detected from the PDF — change it if this is wrong.
              </p>
            </div>
          )}

          {/* Rows that moved money but are not spending. Shown so a missing
              row never reads as a parser failure. */}
          {state === "parsed" && skipped.length > 0 && (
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
                </p>
              ))}
            </div>
          )}

          {/* Parsed transactions preview */}
          {transactions.length > 0 && (
            <div>
              <p style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)", marginBottom: "8px" }}>
                {transactions.length} transaction{transactions.length !== 1 ? "s" : ""} found

              </p>
              <div
                style={{
                  border: "1px solid var(--border-base)",
                  borderRadius: "10px",
                  overflow: "hidden",
                  maxHeight: "240px",
                  overflowY: "auto",
                }}
              >
                {transactions.map((tx, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between px-4 py-2.5"
                    style={{
                      borderBottom: i < transactions.length - 1 ? "1px solid var(--border-base)" : "none",
                      fontSize: "13px",
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <input
                        id={`tx-title-${i}`}
                        value={tx.title}
                        onChange={(e) => renameTransaction(i, e.target.value)}
                        aria-label={`Description for transaction ${i + 1}`}
                        style={{
                          width: "100%",
                          padding: "2px 6px",
                          marginLeft: "-6px",
                          fontSize: "13px",
                          fontWeight: 500,
                          color: "var(--text-primary)",
                          backgroundColor: "transparent",
                          border: "1px solid transparent",
                          borderRadius: "6px",
                          outline: "none",
                        }}
                        onFocus={(e) => {
                          e.currentTarget.style.borderColor = "#36B76B";
                          e.currentTarget.style.backgroundColor = "var(--surface)";
                        }}
                        onBlur={(e) => {
                          e.currentTarget.style.borderColor = "transparent";
                          e.currentTarget.style.backgroundColor = "transparent";
                          if (!e.currentTarget.value.trim()) renameTransaction(i, "Untitled transaction");
                        }}
                      />
                      <p style={{ color: "var(--text-tertiary)", fontSize: "11px" }}>{tx.date ?? "—"}</p>
                    </div>
                    <span
                      style={{
                        fontWeight: 600,
                        // Every parsed row is spending, so there is no second
                        // colour to switch to.
                        color: "#F4A13A",
                        marginLeft: "12px",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {tx.amount != null ? tx.amount.toLocaleString("en-PH", { style: "currency", currency: "PHP" }) : "—"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Error */}
          {state === "error" && (
            <p style={{ fontSize: "13px", color: "#EF4444", marginTop: "8px" }}>{errorMsg}</p>
          )}

          {/* Saved */}
          {state === "saved" && (
            <div
              className="flex items-center gap-2"
              style={{ fontSize: "13px", color: "#36B76B", marginTop: "8px" }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              {savedNote || "Statement saved successfully!"}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-3 px-6 py-4 shrink-0"
          style={{ borderTop: "1px solid var(--border-base)" }}
        >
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

          {state !== "parsed" && state !== "saved" && (
            <button
              onClick={handleParse}
              disabled={!file || isLoading}
              style={{
                padding: "8px 18px",
                fontSize: "13px",
                fontWeight: 500,
                color: "#FFFFFF",
                backgroundColor: !file || isLoading ? "#9CA3AF" : "#36B76B",
                border: "none",
                borderRadius: "8px",
                cursor: !file || isLoading ? "not-allowed" : "pointer",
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
                  Parsing…
                </>
              ) : "Parse PDF"}
            </button>
          )}

          {(state === "parsed" || state === "saving") && (
            <button
              onClick={handleSave}
              disabled={isLoading || transactions.length === 0}
              style={{
                padding: "8px 18px",
                fontSize: "13px",
                fontWeight: 500,
                color: "#FFFFFF",
                backgroundColor: isLoading || transactions.length === 0 ? "#9CA3AF" : "#36B76B",
                border: "none",
                borderRadius: "8px",
                cursor: isLoading || transactions.length === 0 ? "not-allowed" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              {state === "saving" ? "Saving…" : `Save ${transactions.length} transaction${transactions.length !== 1 ? "s" : ""}`}
            </button>
          )}
        </div>
      </div>

      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
