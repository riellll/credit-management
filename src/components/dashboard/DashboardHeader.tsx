"use client";

import { useState } from "react";
import { useTransactions } from "@/hooks/useTransactions";
import UploadPDFModal from "./UploadPDFModal";
import { downloadExport } from "@/lib/csv-import";
import { plural } from "@/lib/utils";

interface Props {
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}

export default function DashboardHeader({ headingRef }: Props) {
  const { data: savedTransactions = [], loading, loadFailed } = useTransactions();
  // Uploads go through the shared modal so every file — PDF or CSV — is
  // reviewed and editable before anything is saved.
  const [showUpload, setShowUpload] = useState(false);

  // Same format the importer reads, so an export doubles as a worked example.
  const handleExport = () => downloadExport(savedTransactions);

  return (
    <div className="mb-6" style={{ animation: "fadeInUp 0.5s ease-out both" }}>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
      <div className="flex items-start justify-between max-lg:flex-wrap max-lg:gap-4">
        <div>
          <h1 ref={headingRef} tabIndex={-1} className="w-fit" style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
            Bank Statement Dashboard
          </h1>
          <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
            {loadFailed
              ? "Your statements are unavailable right now"
              : loading
              ? "Loading..."
              : savedTransactions.length > 0
              ? `${plural(savedTransactions.length, "statement")} · ${plural(savedTransactions.flatMap(s => s.data).length, "total transaction")}`
              : "Upload a PDF statement or a CSV to get started"}
          </p>
        </div>

        <div className="flex items-center gap-2 max-lg:flex-wrap">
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

          {/* Upload button */}
          <button
            onClick={() => setShowUpload(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg cursor-pointer"
            style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface-hover)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface)")}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            Upload
          </button>

          {/* Export button */}
          <button
            onClick={handleExport}
            // Without loaded data this would save an empty file.
            disabled={loading || loadFailed}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg transition-all disabled:cursor-not-allowed disabled:opacity-60"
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

      {showUpload && <UploadPDFModal onClose={() => setShowUpload(false)} />}
    </div>
  );
}
