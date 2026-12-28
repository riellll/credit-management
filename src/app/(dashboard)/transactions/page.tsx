"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { useTransactions, useQueryClient, invalidateTransactions } from "@/hooks/useTransactions";
import { useSession } from "@/lib/auth-client";
import LoadErrorPanel from "@/components/dashboard/LoadErrorPanel";
import RefreshErrorNotice from "@/components/dashboard/RefreshErrorNotice";
import { spendOf, spendByType, statementTypeLabel, isWithinLastDays, newestFirst, STATEMENT_TYPES, type StatementType } from "@/lib/transactions";
import { plural } from "@/lib/utils";

type Tx = {
  _id: string;
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  type?: StatementType;
};

type FlatTx = Tx & { source: string };

const ITEMS_PER_PAGE = 25;

// Badge colour per spending source. Not a direction — every row is spending.
const SOURCE_COLOR: Record<StatementType, string> = {
  credit_card: "#36B76B",
  wallet: "#F4A13A",
  cash: "#6B7280",
};

export default function TransactionsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const { data: savedTransactions = [], loading, loadFailed, refreshFailed, isFetching, refetch } = useTransactions();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | StatementType>("all");
  const [lastThirtyDays, setLastThirtyDays] = useState(false);
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<FlatTx | null>(null);

  const allTxs: FlatTx[] = useMemo(
    () => newestFirst(savedTransactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type, source: s.transaction_name })))),
    [savedTransactions]
  );

  const filtered = useMemo(() => {
    return allTxs.filter((tx) => {
      const matchesSearch =
        !search ||
        tx.title.toLowerCase().includes(search.toLowerCase()) ||
        (tx.date ?? "").includes(search);
      // Filtering is by spending source now — there is no direction to filter on.
      const matchesFilter = filter === "all" || tx.type === filter;
      // Anchored to today on the user's device, not the newest statement.
      const matchesWindow = !lastThirtyDays || isWithinLastDays(tx.date, 30);
      return matchesSearch && matchesFilter && matchesWindow;
    });
  }, [allTxs, search, filter, lastThirtyDays]);

  const totalPages = Math.ceil(filtered.length / ITEMS_PER_PAGE);
  const paginated = filtered.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);

  // Search and filter changes reset `page` themselves, but deleting a
  // transaction doesn't — so deleting the last row on, say, page 2 left
  // `page` at 2 after `filtered` shrank to one page, and the table rendered
  // "No transactions match your search" with no control left to get back to
  // page 1, even though every other transaction was still there.
  useEffect(() => {
    if (page > totalPages) setPage(Math.max(1, totalPages));
  }, [page, totalPages]);

  const totalSpend = allTxs.reduce((s, t) => s + spendOf(t.amount), 0);
  const bySource = spendByType(allTxs);

  const deleteMutation = useMutation({
    mutationFn: async (transactionId: string) => {
      const res = await fetch("/api/transactions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "transaction", transaction_id: transactionId }),
      });
      if (!res.ok) throw new Error("Failed to delete transaction");
    },
    onSuccess: async () => {
      await invalidateTransactions(queryClient, userId);
      router.refresh(); // keep the analytics server component in sync
    },
    onSettled: () => setDeleteTarget(null),
  });

  const deleting = deleteMutation.isPending;

  const handleDeleteTransaction = () => {
    if (!deleteTarget) return;
    deleteMutation.mutate(deleteTarget._id);
  };

  const fmt = (n: number) => {
    if (n >= 1_000_000) return `₱${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `₱${(n / 1_000).toFixed(1)}K`;
    return `₱${n.toFixed(2)}`;
  };

  return (
    <>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      <main className="flex-1 overflow-y-auto has-data-refresh-failed:scroll-pt-32">
        <div className="max-w-[900px] mx-auto px-6 py-6 pb-24">

          {/* Header */}
          <div className="mb-6" style={{ animation: "fadeInUp 0.5s ease-out both" }}>
            <h1 ref={headingRef} tabIndex={-1} className="w-fit" style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
              Transactions
            </h1>
            <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
              {loadFailed ? "Your statements are unavailable right now" : loading ? "Loading..." : `${plural(allTxs.length, "total transaction")} across ${plural(savedTransactions.length, "statement")}`}
            </p>
          </div>

          <RefreshErrorNotice refreshFailed={refreshFailed} onRetry={refetch} retrying={isFetching} headingRef={headingRef} />
          {loadFailed ? (
            <LoadErrorPanel onRetry={refetch} retrying={isFetching} headingRef={headingRef} />
          ) : (
          <>
          {/* Summary cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6" style={{ animation: "fadeInUp 0.5s ease-out 0.05s both" }}>
            {[
              { label: "Total Spend", value: fmt(totalSpend), color: "#F4A13A", bg: "rgba(244,161,58,0.08)" },
              { label: "On Credit Card", value: fmt(bySource.credit_card), color: "#36B76B", bg: "rgba(54,183,107,0.08)" },
              { label: "Wallet & Cash", value: fmt(bySource.wallet + bySource.cash), color: "#6B7280", bg: "rgba(107,114,128,0.08)" },
            ].map((card) => (
              <div
                key={card.label}
                className="p-4 rounded-xl"
                style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
              >
                <p style={{ fontSize: "11px", fontWeight: 500, color: "var(--text-secondary)", marginBottom: "6px" }}>{card.label}</p>
                <p style={{ fontSize: "24px", fontWeight: 700, color: card.color, letterSpacing: "-0.04em", lineHeight: 1 }}>
                  {loading ? "—" : card.value}
                </p>
              </div>
            ))}
          </div>

          {/* Search + filter bar */}
          <div
            className="flex items-center gap-3 mb-4 max-lg:flex-wrap"
            style={{ animation: "fadeInUp 0.5s ease-out 0.1s both" }}
          >
            {/* Search */}
            <div
              className="flex items-center gap-2 flex-1 px-3 py-2 rounded-lg max-sm:basis-full"
              style={{ border: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search transactions..."
                className="flex-1 bg-transparent outline-none"
                style={{ fontSize: "13px", color: "var(--text-medium)" }}
              />
              {search && (
                <button onClick={() => setSearch("")} style={{ color: "var(--text-tertiary)" }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              )}
            </div>

            {/* Last 30 days toggle */}
            <button
              type="button"
              aria-pressed={lastThirtyDays}
              onClick={() => { setLastThirtyDays((on) => !on); setPage(1); }}
              className="px-3 py-2 rounded-lg transition-all"
              style={{
                fontSize: "12px",
                fontWeight: lastThirtyDays ? 600 : 400,
                whiteSpace: "nowrap",
                border: `1px solid ${lastThirtyDays ? "#36B76B" : "var(--border-base)"}`,
                backgroundColor: lastThirtyDays ? "rgba(54,183,107,0.08)" : "var(--surface)",
                color: lastThirtyDays ? "#36B76B" : "var(--text-secondary)",
              }}
            >
              Last 30 days
            </button>

            {/* Filter pills */}
            <div className="flex items-center gap-1.5" style={{ backgroundColor: "var(--surface-hover)", borderRadius: "8px", padding: "3px" }}>
              {(["all", ...STATEMENT_TYPES] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => { setFilter(f); setPage(1); }}
                  className="px-3 py-1.5 rounded-md transition-all"
                  style={{
                    fontSize: "12px",
                    fontWeight: filter === f ? 500 : 400,
                    color: filter === f ? "var(--text-primary)" : "var(--text-secondary)",
                    backgroundColor: filter === f ? "var(--surface)" : "transparent",
                    boxShadow: filter === f ? "0px 1px 2px rgba(0,0,0,0.08)" : "none",
                  }}
                >
                  {f === "all" ? "All" : statementTypeLabel(f)}
                </button>
              ))}
            </div>

            {/* Result count */}
            {!loading && (
              <span
                className="px-2 py-1 rounded"
                style={{ fontSize: "11px", fontWeight: 500, color: "#36B76B", backgroundColor: "rgba(54,183,107,0.1)", whiteSpace: "nowrap" }}
              >
                {filtered.length} results
              </span>
            )}
          </div>

          {/* Table */}
          <div
            className="rounded-xl overflow-hidden mb-5"
            style={{
              backgroundColor: "var(--surface)",
              border: "1px solid var(--border-base)",
              boxShadow: "0px 1px 2px rgba(0,0,0,0.05)",
              animation: "fadeInUp 0.5s ease-out 0.15s both",
            }}
          >
            {loading ? (
              <div className="p-10 flex items-center justify-center gap-2">
                <div className="w-5 h-5 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
                <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading transactions...</span>
              </div>
            ) : paginated.length === 0 ? (
              <div className="p-10 flex flex-col items-center gap-3">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#D1D5DB" strokeWidth="1.5">
                  <path d="M3 7h18M3 12h18M3 17h12" />
                </svg>
                <p style={{ fontSize: "13px", color: "var(--text-tertiary)" }}>
                  {allTxs.length === 0
                    ? "No transactions yet. Upload a PDF bank statement to get started."
                    : lastThirtyDays
                      ? "No transactions in the last 30 days."
                      : "No transactions match your search."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap">
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--border-base)" }}>
                      {["Transaction", "Statement", "Date", "Post Date", "Source", "Amount", ""].map((col) => (
                        <th
                          key={col}
                          className="px-2.5 py-3 text-left"
                          style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.05em" }}
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {paginated.map((tx, i) => {
                      const typeLabel = statementTypeLabel(tx.type);
                      const typeColor = SOURCE_COLOR[tx.type ?? "wallet"] ?? "#9CA3AF";
                      const typeBg = `${typeColor}1F`;

                      return (
                        <tr
                          key={i}
                          style={{
                            borderBottom: i < paginated.length - 1 ? "1px solid var(--border-base)" : "none",
                            animation: `fadeInUp 0.4s ease-out ${0.04 * (i % ITEMS_PER_PAGE)}s both`,
                          }}
                          onMouseEnter={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "var(--surface-hover)")}
                          onMouseLeave={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "transparent")}
                        >
                          <td className="px-2.5 py-3">
                            <div className="flex items-center gap-2">
                              <div
                                className="flex items-center justify-center shrink-0"
                                style={{ width: "24px", height: "24px", borderRadius: "6px", backgroundColor: "rgba(54,183,107,0.1)" }}
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#36B76B" strokeWidth="2">
                                  <path d="M20 11H4M20 7H4M7 21V4a1 1 0 0 1 1-1h4a1 1 0 0 1 0 12H7" />
                                </svg>
                              </div>
                              <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-primary)" }} className="truncate max-w-[180px] lg:max-xl:max-w-[140px]">
                                {tx.title}
                              </span>
                            </div>
                          </td>
                          <td className="px-2.5 py-3">
                            <span style={{ fontSize: "11px", color: "var(--text-tertiary)" }} className="truncate max-w-[120px] lg:max-xl:max-w-[100px] block">{tx.source}</span>
                          </td>
                          <td className="px-2.5 py-3">
                            <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-secondary)" }}>{tx.date ?? "—"}</span>
                          </td>
                          <td className="px-2.5 py-3">
                            <span style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>{tx.post ?? "—"}</span>
                          </td>
                          <td className="px-2.5 py-3">
                            <span style={{ fontSize: "11px", fontWeight: 600, color: typeColor, backgroundColor: typeBg, padding: "2px 8px", borderRadius: "4px" }}>
                              {typeLabel}
                            </span>
                          </td>
                          <td className="px-2.5 py-3">
                            <span style={{ fontSize: "12px", fontWeight: 600, color: typeof tx.amount === "number" ? "var(--text-primary)" : "var(--text-tertiary)" }}>
                              {typeof tx.amount === "number"
                                ? `₱${Math.abs(tx.amount).toFixed(2)}`
                                : "—"}
                            </span>
                          </td>
                          <td className="px-3 py-3">
                            <button
                              onClick={() => setDeleteTarget(tx)}
                              style={{ padding: "4px", borderRadius: "6px", border: "none", backgroundColor: "transparent", cursor: "pointer", color: "var(--text-tertiary)", display: "flex", alignItems: "center" }}
                              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "#EF4444"; (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(239,68,68,0.08)"; }}
                              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-tertiary)"; (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                              title="Delete transaction"
                            >
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <polyline points="3 6 5 6 21 6" />
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                                <path d="M10 11v6M14 11v6" />
                                <path d="M9 6V4h6v2" />
                              </svg>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between" style={{ animation: "fadeInUp 0.5s ease-out 0.2s both" }}>
              <p style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>
                Showing {(page - 1) * ITEMS_PER_PAGE + 1}–{Math.min(page * ITEMS_PER_PAGE, filtered.length)} of {filtered.length}
              </p>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="flex items-center justify-center w-8 h-8 rounded-lg transition-all"
                  style={{
                    border: "1px solid var(--border-base)",
                    backgroundColor: "var(--surface)",
                    color: page === 1 ? "var(--text-tertiary)" : "var(--text-secondary)",
                    cursor: page === 1 ? "not-allowed" : "pointer",
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </button>
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  const p = Math.max(1, Math.min(totalPages - 4, page - 2)) + i;
                  return (
                    <button
                      key={p}
                      onClick={() => setPage(p)}
                      className="flex items-center justify-center w-8 h-8 rounded-lg transition-all"
                      style={{
                        fontSize: "12px",
                        fontWeight: p === page ? 600 : 400,
                        border: `1px solid ${p === page ? "#36B76B" : "var(--border-base)"}`,
                        backgroundColor: p === page ? "rgba(54,183,107,0.08)" : "var(--surface)",
                        color: p === page ? "#36B76B" : "var(--text-secondary)",
                      }}
                    >
                      {p}
                    </button>
                  );
                })}
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  className="flex items-center justify-center w-8 h-8 rounded-lg transition-all"
                  style={{
                    border: "1px solid var(--border-base)",
                    backgroundColor: "var(--surface)",
                    color: page === totalPages ? "var(--text-tertiary)" : "var(--text-secondary)",
                    cursor: page === totalPages ? "not-allowed" : "pointer",
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              </div>
            </div>
          )}
          </>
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
              <p style={{ fontSize: "15px", fontWeight: 700, color: "var(--text-primary)" }}>Delete transaction?</p>
              <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                <span style={{ fontWeight: 600, color: "var(--text-medium)" }}>{deleteTarget.title}</span> will be permanently removed.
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
                onClick={handleDeleteTransaction}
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
