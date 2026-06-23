"use client";

import { isCredit, type StatementType } from "@/lib/transactions";

type Tx = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  type?: StatementType;
};

type SavedTransaction = {
  id: string;
  data: Tx[];
  type?: StatementType;
  transaction_name: string;
  createdAt: string;
};

interface Props {
  savedTransactions: SavedTransaction[];
  loading: boolean;
}

export default function TransactionTable({ savedTransactions, loading }: Props) {
  // All flattened with source name
  type FlatTx = Tx & { source: string; sourceId: string };
  const allTxs: FlatTx[] = savedTransactions.flatMap((s) =>
    s.data.map((t) => ({ ...t, type: t.type ?? s.type, source: s.transaction_name, sourceId: s.id }))
  );

  const getConversionRate = (tx: FlatTx): { label: string; color: string } => {
    if (tx.amount == null) return { label: "—", color: "#9CA3AF" };
    return isCredit(tx.amount, tx.type)
      ? { label: "Credit", color: "#36B76B" }
      : { label: "Debit", color: "#F4A13A" };
  };

  return (
    <div
      className="mb-5 rounded-xl overflow-hidden"
      style={{
        backgroundColor: "var(--surface)",
        border: "1px solid var(--border-base)",
        boxShadow: "0px 1px 2px rgba(0,0,0,0.05)",
        animation: "fadeInUp 0.5s ease-out 0.35s both",
      }}
    >
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      {/* Header */}
      <div className="flex items-center justify-between p-5 pb-4" style={{ borderBottom: "1px solid var(--border-base)" }}>
        <p style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>Most Recent Transactions</p>
        <div className="flex items-center gap-2">
          <span
            className="px-2 py-0.5 rounded"
            style={{ fontSize: "11px", fontWeight: 500, backgroundColor: "rgba(54,183,107,0.1)", color: "#36B76B" }}
          >
            {allTxs.length} total
          </span>
        </div>
      </div>

      {loading ? (
        <div className="p-8 flex items-center justify-center">
          <div className="w-5 h-5 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
          <span className="ml-2" style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading...</span>
        </div>
      ) : allTxs.length === 0 ? (
        <div className="p-8 flex flex-col items-center gap-2">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#D1D5DB" strokeWidth="1.5">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
          <p style={{ fontSize: "13px", color: "var(--text-tertiary)" }}>No transactions yet. Upload a PDF to get started.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border-base)" }}>
                {["Transaction", "Date", "Post Date", "Type", "Amount"].map((col) => (
                  <th
                    key={col}
                    className="px-5 py-3 text-left"
                    style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.05em" }}
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allTxs.slice(0, 50).map((tx, i) => {
                const { label: typeLabel, color: typeColor } = getConversionRate(tx);
                const credit = isCredit(tx.amount, tx.type);
                return (
                  <tr
                    key={i}
                    style={{
                      borderBottom: i < allTxs.length - 1 ? "1px solid var(--border-base)" : "none",
                      animation: `fadeInUp 0.4s ease-out ${0.05 * (i % 10)}s both`,
                    }}
                    onMouseEnter={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "var(--surface-hover)")}
                    onMouseLeave={(e) => ((e.currentTarget as HTMLTableRowElement).style.backgroundColor = "transparent")}
                  >
                    {/* Transaction name */}
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <div
                          className="flex items-center justify-center shrink-0"
                          style={{ width: "24px", height: "24px", borderRadius: "6px", backgroundColor: "rgba(54,183,107,0.1)" }}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#36B76B" strokeWidth="2">
                            <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                          </svg>
                        </div>
                        <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-primary)" }} className="truncate max-w-[180px]">
                          {tx.title}
                        </span>
                      </div>
                    </td>
                    {/* Date */}
                    <td className="px-5 py-3">
                      <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-secondary)" }}>{tx.date ?? "—"}</span>
                    </td>
                    {/* Post date */}
                    <td className="px-5 py-3">
                      <span style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>{tx.post ?? "—"}</span>
                    </td>
                    {/* Type */}
                    <td className="px-5 py-3">
                      <span
                        style={{
                          fontSize: "11px",
                          fontWeight: 600,
                          color: typeColor,
                          backgroundColor: typeColor === "#36B76B" ? "#D4F1E0" : "rgba(244,161,58,0.12)",
                          padding: "2px 8px",
                          borderRadius: "4px",
                        }}
                      >
                        {typeLabel}
                      </span>
                    </td>
                    {/* Amount */}
                    <td className="px-5 py-3">
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 600,
                          color: typeof tx.amount === "number" ? (credit ? "#36B76B" : "#EF4444") : "#9CA3AF",
                        }}
                      >
                        {typeof tx.amount === "number"
                          ? `${credit ? "+" : "-"}$${Math.abs(tx.amount).toFixed(2)}`
                          : "—"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {allTxs.length > 50 && (
            <div className="px-5 py-3" style={{ borderTop: "1px solid var(--border-base)" }}>
              <p style={{ fontSize: "11px", color: "var(--text-tertiary)" }}>Showing 50 of {allTxs.length} transactions</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
