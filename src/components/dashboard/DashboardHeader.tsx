"use client";

import { useState, useRef } from "react";

type Tx = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  raw?: string;
};

type SavedTransaction = {
  id: string;
  data: Tx[];
  user_id: string;
  transaction_name: string;
  createdAt: string;
  updatedAt: string;
};

interface Props {
  savedTransactions: SavedTransaction[];
  setSavedTransactions: (txs: SavedTransaction[]) => void;
  session: { user?: { id?: string; name?: string; email?: string } };
}

export default function DashboardHeader({ savedTransactions, setSavedTransactions, session }: Props) {
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [parsedTxs, setParsedTxs] = useState<Tx[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccess(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/pdf_extraction", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) { setError(data?.error || "Failed to parse"); return; }
      if (Array.isArray(data.transactions)) {
        setParsedTxs(data.transactions);
        // auto-save
        setSaving(true);
        const saveRes = await fetch("/api/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transactions: data.transactions,
            user_id: session?.user?.id,
            statement_type: data.statementType ?? "debit",
          }),
        });
        const saveData = await saveRes.json();
        if (saveRes.ok) {
          setSuccess(`Saved as "${saveData.transaction.transaction_name}"`);
          const listRes = await fetch("/api/transactions");
          const listData = await listRes.json();
          if (listRes.ok && listData.success) setSavedTransactions(listData.transactions);
        } else {
          setError(saveData?.error || "Save failed");
        }
        setSaving(false);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleExport = () => {
    const allTxs = savedTransactions.flatMap((s) => s.data);
    if (!allTxs.length) return;
    const header = ["date", "post", "title", "amount"];
    const rows = allTxs.map((t) =>
      header.map((h) => {
        const v = (t as Record<string, unknown>)[h];
        return typeof v === "string" ? `"${v.replace(/"/g, '""')}"` : (v ?? "");
      }).join(",")
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "transactions.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mb-6" style={{ animation: "fadeInUp 0.5s ease-out both" }}>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
      <div className="flex items-start justify-between">
        <div>
          <h1 style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
            Bank Statement Dashboard
          </h1>
          <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
            {savedTransactions.length > 0
              ? `${savedTransactions.length} statement${savedTransactions.length !== 1 ? "s" : ""} · ${savedTransactions.flatMap(s => s.data).length} total transactions`
              : "Upload a PDF bank statement to get started"}
          </p>
          {error && <p style={{ fontSize: "12px", color: "#EF4444", marginTop: "4px" }}>{error}</p>}
          {success && <p style={{ fontSize: "12px", color: "#36B76B", marginTop: "4px" }}>{success}</p>}
        </div>

        <div className="flex items-center gap-2">
          {/* Date range selector */}
          <button
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg transition-all"
            style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface-hover)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface)")}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            Last 7 days
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          {/* Upload PDF button */}
          <label
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg cursor-pointer transition-all"
            style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLLabelElement).style.backgroundColor = "var(--surface-hover)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLLabelElement).style.backgroundColor = "var(--surface)")}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            {uploading || saving ? "Processing..." : "Upload PDF"}
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={handleUpload}
              disabled={uploading || saving}
            />
          </label>

          {/* Export button */}
          <button
            onClick={handleExport}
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
            Export
          </button>
        </div>
      </div>
    </div>
  );
}
