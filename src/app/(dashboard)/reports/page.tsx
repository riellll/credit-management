"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { useTransactions, useQueryClient, invalidateTransactions, type SavedTransaction } from "@/hooks/useTransactions";
import { useSession } from "@/lib/auth-client";
import { totalSpend, spendByType, spendOf } from "@/lib/transactions";
import { neutralizeCsvFormula } from "@/lib/utils";

export default function ReportsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const { data: savedTransactions = [], isLoading: loading } = useTransactions();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavedTransaction | null>(null);

  // Auto-expand the first statement once, on initial load.
  const autoExpandedRef = useRef(false);
  useEffect(() => {
    if (!autoExpandedRef.current && savedTransactions.length > 0) {
      autoExpandedRef.current = true;
      setExpanded(savedTransactions[0].id);
    }
  }, [savedTransactions]);

  const allTxs = useMemo(
    () => savedTransactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type }))),
    [savedTransactions]
  );
  const grandSpend = totalSpend(allTxs);
  const grandBySource = spendByType(allTxs);

  const fmt = (n: number) =>
    n >= 1_000_000 ? `₱${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `₱${(n / 1_000).toFixed(1)}K` : `₱${n.toFixed(2)}`;

  const handleExportStatement = (stmt: SavedTransaction) => {
    const header = ["date", "post", "title", "amount"];
    const rows = stmt.data.map((t) =>
      header.map((h) => {
        const v = (t as Record<string, unknown>)[h];
        return typeof v === "string" ? `"${neutralizeCsvFormula(v).replace(/"/g, '""')}"` : (v ?? "");
      }).join(",")
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${stmt.transaction_name.replace(/\s+/g, "_")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const deleteMutation = useMutation({
    mutationFn: async (statementId: string) => {
      const res = await fetch("/api/transactions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "statement", statement_id: statementId }),
      });
      if (!res.ok) throw new Error("Failed to delete statement");
    },
    onSuccess: async (_data, statementId) => {
      if (expanded === statementId) setExpanded(null);
      await invalidateTransactions(queryClient, userId);
      router.refresh(); // keep the analytics server component in sync
    },
    onSettled: () => setDeleteTarget(null),
  });

  const deleting = deleteMutation.isPending;

  const handleDeleteStatement = () => {
    if (!deleteTarget) return;
    deleteMutation.mutate(deleteTarget.id);
  };

  const handleExportAll = () => {
    const header = ["statement", "date", "post", "title", "amount"];
    const rows = savedTransactions.flatMap((s) =>
      s.data.map((t) =>
        [
          `"${neutralizeCsvFormula(s.transaction_name).replace(/"/g, '""')}"`,
          t.date ?? "",
          t.post ?? "",
          `"${neutralizeCsvFormula(t.title).replace(/"/g, '""')}"`,
          t.amount ?? "",
        ].join(",")
      )
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "all_statements.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes progressFill {
          from { width: 0; }
        }
      `}</style>

      <main className="flex-1 overflow-y-auto">
        <div className="max-w-[900px] mx-auto px-6 py-6">

          {/* Header */}
          <div className="flex items-start justify-between mb-6" style={{ animation: "fadeInUp 0.5s ease-out both" }}>
            <div>
              <h1 style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
                Reports
              </h1>
              <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
                {loading ? "Loading..." : `${savedTransactions.length} statement${savedTransactions.length !== 1 ? "s" : ""} · ${allTxs.length} total transactions`}
              </p>
            </div>
            {!loading && savedTransactions.length > 0 && (
              <button
                onClick={handleExportAll}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg transition-all"
                style={{ fontSize: "12px", fontWeight: 500, color: "#FFFFFF", backgroundColor: "#36B76B", border: "none" }}
                onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "#2da55e")}
                onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "#36B76B")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                Export All
              </button>
            )}
          </div>

          {/* Grand summary cards */}
          <div className="grid grid-cols-3 gap-4 mb-6" style={{ animation: "fadeInUp 0.5s ease-out 0.05s both" }}>
            {[
              { label: "Total Spend (all)", value: fmt(grandSpend), color: "#F4A13A" },
              { label: "On Credit Card", value: fmt(grandBySource.credit_card), color: "#36B76B" },
              { label: "Statements Uploaded", value: savedTransactions.length.toString(), color: "#6B7280" },
            ].map((c) => (
              <div
                key={c.label}
                className="p-4 rounded-xl"
                style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
              >
                <p style={{ fontSize: "11px", fontWeight: 500, color: "var(--text-secondary)", marginBottom: "6px" }}>{c.label}</p>
                <p style={{ fontSize: "24px", fontWeight: 700, color: c.color, letterSpacing: "-0.04em", lineHeight: 1 }}>
                  {loading ? "—" : c.value}
                </p>
              </div>
            ))}
          </div>

          {/* Statement list */}
          {loading ? (
            <div
              className="p-10 rounded-xl flex items-center justify-center gap-2"
              style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)" }}
            >
              <div className="w-5 h-5 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
              <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading statements...</span>
            </div>
          ) : savedTransactions.length === 0 ? (
            <div
              className="p-10 rounded-xl flex flex-col items-center gap-3"
              style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)" }}
            >
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#D1D5DB" strokeWidth="1.5">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="8" y1="13" x2="16" y2="13" />
                <line x1="8" y1="17" x2="16" y2="17" />
              </svg>
              <p style={{ fontSize: "13px", color: "var(--text-tertiary)" }}>No statements yet. Upload a PDF bank statement to get started.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {savedTransactions.map((stmt, idx) => {
                const stmtSpend = totalSpend(stmt.data);
                const stmtCount = stmt.data.length;
                const stmtAvg = stmtCount > 0 ? stmtSpend / stmtCount : 0;
                // Bar shows this statement's weight against the largest one,
                // since there is no income to measure spending against.
                const spendPct = grandSpend > 0 ? Math.min(100, (stmtSpend / grandSpend) * 100) : 0;
                const isOpen = expanded === stmt.id;
                const uploadedDate = new Date(stmt.createdAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

                return (
                  <div
                    key={stmt.id}
                    className="rounded-xl overflow-hidden relative"
                    style={{
                      backgroundColor: "var(--surface)",
                      border: `1px solid ${isOpen ? "#36B76B" : "var(--border-base)"}`,
                      boxShadow: isOpen ? "0px 0px 0px 3px rgba(54,183,107,0.1)" : "0px 1px 2px rgba(0,0,0,0.05)",
                      animation: `fadeInUp 0.4s ease-out ${0.05 + idx * 0.06}s both`,
                      transition: "border-color 0.15s, box-shadow 0.15s",
                    }}
                  >
                    {/* Statement header row */}
                    <div
                      role="button"
                      tabIndex={0}
                      className="w-full flex items-center justify-between px-5 py-4 text-left cursor-pointer"
                      onClick={() => setExpanded(isOpen ? null : stmt.id)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setExpanded(isOpen ? null : stmt.id); }}
                    >
                      <div className="flex items-center gap-3">
                        {/* Icon */}
                        <div
                          className="flex items-center justify-center shrink-0"
                          style={{ width: "36px", height: "36px", borderRadius: "10px", backgroundColor: isOpen ? "rgba(54,183,107,0.1)" : "var(--surface-hover)" }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={isOpen ? "#36B76B" : "#6B7280"} strokeWidth="2">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                            <polyline points="14 2 14 8 20 8" />
                          </svg>
                        </div>
                        <div>
                          <p style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-primary)" }}>{stmt.transaction_name}</p>
                          <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "1px" }}>Uploaded {uploadedDate} · {stmt.data.length} transactions</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-6">
                        <div className="text-right">
                          <p style={{ fontSize: "10px", color: "var(--text-tertiary)", marginBottom: "1px" }}>Spent</p>
                          <p style={{ fontSize: "13px", fontWeight: 600, color: "#F4A13A" }}>{fmt(stmtSpend)}</p>
                        </div>
                        <div className="text-right">
                          <p style={{ fontSize: "10px", color: "var(--text-tertiary)", marginBottom: "1px" }}>Average</p>
                          <p style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-primary)" }}>{fmt(stmtAvg)}</p>
                        </div>
                        <div className="text-right">
                          <p style={{ fontSize: "10px", color: "var(--text-tertiary)", marginBottom: "1px" }}>Share</p>
                          <p style={{ fontSize: "13px", fontWeight: 600, color: "#36B76B" }}>{spendPct.toFixed(0)}%</p>
                        </div>
                        <div className="text-right">
                          {/* Delete statement button */}
                    <button
                      onClick={(e) => { e.stopPropagation(); setDeleteTarget(stmt); }}
                      className=""
                      style={{ padding: "4px", borderRadius: "6px", border: "none", backgroundColor: "transparent", cursor: "pointer", color: "var(--text-tertiary)" }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "#EF4444"; (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(239,68,68,0.08)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-tertiary)"; (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      title="Delete statement"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                        <path d="M10 11v6M14 11v6" />
                        <path d="M9 6V4h6v2" />
                      </svg>
                    </button>
                        </div>
                        <svg
                          width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2"
                          style={{ transform: isOpen ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }}
                        >
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      </div>
                    </div>

                    {/* Spend bar */}
                    <div style={{ height: "3px", backgroundColor: "var(--surface-hover)" }}>
                      <div
                        style={{
                          height: "100%",
                          backgroundColor: "#F4A13A",
                          width: `${spendPct}%`,
                          animation: "progressFill 0.8s ease-out 0.3s both",
                          transition: "width 0.3s",
                        }}
                      />
                    </div>

                    {/* Expanded: transaction preview */}
                    {isOpen && (
                      <div style={{ borderTop: "1px solid var(--border-base)" }}>
                        {/* Action bar */}
                        <div
                          className="flex items-center justify-between px-5 py-3"
                          style={{ borderBottom: "1px solid var(--border-base)" }}
                        >
                          <p style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)" }}>
                            {stmt.data.length} transactions
                          </p>
                          <button
                            onClick={() => handleExportStatement(stmt)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all"
                            style={{ fontSize: "11px", fontWeight: 500, color: "#36B76B", border: "1px solid rgba(54,183,107,0.3)", backgroundColor: "rgba(54,183,107,0.05)" }}
                            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(54,183,107,0.12)")}
                            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(54,183,107,0.05)")}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                              <polyline points="7 10 12 15 17 10" />
                              <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                            Export CSV
                          </button>
                        </div>

                        {/* Mini table */}
                        <div className="overflow-x-auto">
                          <table className="w-full">
                            <thead>
                              <tr style={{ borderBottom: "1px solid #F0F0F0" }}>
                                {["Transaction", "Date", "Amount"].map((col) => (
                                  <th
                                    key={col}
                                    className="px-5 py-2.5 text-left"
                                    style={{ fontSize: "10px", fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.05em" }}
                                  >
                                    {col}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {stmt.data.map((tx, i) => (
                                <tr
                                  key={i}
                                  style={{ borderBottom: i < stmt.data.length - 1 ? "1px solid var(--border-base)" : "none" }}
                                  onMouseEnter={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "var(--surface-hover)")}
                                  onMouseLeave={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "transparent")}
                                >
                                  <td className="px-5 py-2.5">
                                    <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)" }} className="truncate max-w-[220px] block">
                                      {tx.title}
                                    </span>
                                  </td>
                                  <td className="px-5 py-2.5">
                                    <span style={{ fontSize: "11px", color: "var(--text-tertiary)" }}>{tx.date ?? "—"}</span>
                                  </td>
                                  <td className="px-5 py-2.5">
                                    <span style={{ fontSize: "12px", fontWeight: 600, color: typeof tx.amount === "number" ? "var(--text-primary)" : "var(--text-tertiary)" }}>
                                      {typeof tx.amount === "number"
                                        ? `₱${spendOf(tx.amount).toFixed(2)}`
                                        : "—"}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Delete confirmation dialog */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ backgroundColor: "rgba(0,0,0,0.4)" }}
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            className="rounded-xl p-6 flex flex-col gap-4"
            style={{ backgroundColor: "var(--surface)", width: "360px", boxShadow: "0px 20px 60px rgba(0,0,0,0.15)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col gap-1">
              <p style={{ fontSize: "15px", fontWeight: 700, color: "var(--text-primary)" }}>Delete statement?</p>
              <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                <span style={{ fontWeight: 600, color: "var(--text-medium)" }}>{deleteTarget.transaction_name}</span> and all{" "}
                {deleteTarget.data.length} transaction{deleteTarget.data.length !== 1 ? "s" : ""} will be permanently removed.
              </p>
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                style={{ padding: "8px 16px", borderRadius: "8px", fontSize: "13px", fontWeight: 500, color: "var(--text-medium)", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)", cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteStatement}
                disabled={deleting}
                style={{ padding: "8px 16px", borderRadius: "8px", fontSize: "13px", fontWeight: 500, color: "#FFFFFF", border: "none", backgroundColor: deleting ? "#F87171" : "#EF4444", cursor: deleting ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: "6px" }}
              >
                {deleting && <div className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />}
                {deleting ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
