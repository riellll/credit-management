"use client";

import type { StatementType, MonthlyTrends } from "@/lib/transactions";

interface Props {
  totalSpend: number;
  bySource: Record<StatementType, number>;
  txCount: number;
  trends: MonthlyTrends | null;
}

interface MetricCardProps {
  title: string;
  value: string;
  trend: number | null;
  icon: React.ReactNode;
  iconBg: string;
  delay: string;
}

function MetricCard({ title, value, trend, icon, iconBg, delay }: MetricCardProps) {
  const positive = (trend ?? 0) >= 0;
  return (
    <div
      className="p-5 rounded-xl"
      style={{
        backgroundColor: "var(--surface)",
        border: "1px solid var(--border-base)",
        boxShadow: "0px 1px 2px rgba(0,0,0,0.05)",
        animation: `fadeInUp 0.5s ease-out ${delay} both`,
      }}
    >
      <div className="flex items-start justify-between mb-3">
        <p style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-secondary)" }}>{title}</p>
        <div
          className="flex items-center justify-center"
          style={{ width: "32px", height: "32px", borderRadius: "8px", backgroundColor: iconBg }}
        >
          {icon}
        </div>
      </div>
      <p style={{ fontSize: "28px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.05em", lineHeight: 1 }}>
        {value}
      </p>
      <div className="mt-2 flex items-center gap-1">
        {trend === null ? (
          <span style={{ fontSize: "11px", color: "var(--text-tertiary)" }}>Not enough history yet</span>
        ) : (
          <>
            <span
              className="flex items-center gap-0.5 px-1.5 py-0.5"
              style={{
                fontSize: "11px",
                fontWeight: 600,
                borderRadius: "4px",
                color: positive ? "#36B76B" : "#EF4444",
                backgroundColor: positive ? "#D4F1E0" : "#FEF2F2",
              }}
            >
              {positive ? (
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
                  <polyline points="17 6 23 6 23 12" />
                </svg>
              ) : (
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="23 18 13.5 8.5 8.5 13.5 1 6" />
                  <polyline points="17 18 23 18 23 12" />
                </svg>
              )}
              {Math.abs(trend)}%
            </span>
            <span style={{ fontSize: "11px", color: "var(--text-tertiary)" }}>vs last month</span>
          </>
        )}
      </div>
    </div>
  );
}

export default function MetricGrid({ totalSpend, bySource, txCount, trends }: Props) {
  const fmt = (n: number) => {
    if (n >= 1_000_000) return `₱${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `₱${(n / 1_000).toFixed(1)}K`;
    return `₱${n.toFixed(0)}`;
  };

  return (
    <>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <MetricCard
          title="Total Spend"
          value={fmt(totalSpend)}
          trend={trends?.spend ?? null}
          delay="0.05s"
          iconBg="rgba(244,161,58,0.12)"
          icon={
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#F4A13A" strokeWidth="2">
              <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
            </svg>
          }
        />
        <MetricCard
          title="On Credit Card"
          value={fmt(bySource.credit_card)}
          trend={trends?.card ?? null}
          delay="0.1s"
          iconBg="rgba(54,183,107,0.12)"
          icon={
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#36B76B" strokeWidth="2">
              <rect x="2" y="5" width="20" height="14" rx="2" />
              <line x1="2" y1="10" x2="22" y2="10" />
            </svg>
          }
        />
        <MetricCard
          title="Transactions"
          value={txCount.toString()}
          trend={trends?.count ?? null}
          delay="0.15s"
          iconBg="rgba(107,114,128,0.1)"
          icon={
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6B7280" strokeWidth="2">
              <path d="M3 7h18M3 12h18M3 17h12" />
            </svg>
          }
        />
      </div>
    </>
  );
}
