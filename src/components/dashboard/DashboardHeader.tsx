"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { useTransactions, useQueryClient, invalidateTransactions } from "@/hooks/useTransactions";
import { neutralizeCsvFormula } from "@/lib/utils";

interface Props {
  session: { user?: { id?: string; name?: string; email?: string } };
}

export default function DashboardHeader({ session }: Props) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const userId = session?.user?.id;
  const { data: savedTransactions = [] } = useTransactions();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to parse");
      if (!Array.isArray(data.transactions)) throw new Error("No transactions found");

      const saveRes = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactions: data.transactions,
          statement_type: data.statementType ?? "wallet",
        }),
      });
      const saveData = await saveRes.json();
      if (!saveRes.ok) throw new Error(saveData?.error || "Save failed");
      return saveData.transaction.transaction_name as string;
    },
    onSuccess: async (name) => {
      setError(null);
      setSuccess(`Saved as "${name}"`);
      await invalidateTransactions(queryClient, userId);
      router.refresh(); // keep the analytics server component in sync
    },
    onError: (err) => {
      setSuccess(null);
      setError((err as Error).message);
    },
  });

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadMutation.mutate(file, {
      onSettled: () => {
        if (fileInputRef.current) fileInputRef.current.value = "";
      },
    });
  };

  const busy = uploadMutation.isPending;

  const handleExport = () => {
    const allTxs = savedTransactions.flatMap((s) => s.data);
    if (!allTxs.length) return;
    const header = ["date", "post", "title", "amount"];
    const rows = allTxs.map((t) =>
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
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg"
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
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg cursor-pointer"
            style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLLabelElement).style.backgroundColor = "var(--surface-hover)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLLabelElement).style.backgroundColor = "var(--surface)")}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            {busy ? "Processing..." : "Upload PDF"}
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={handleUpload}
              disabled={busy}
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
