"use client";

import type { StatementType } from "@/lib/transactions";

interface Props {
  totalSpend: number;
  bySource: Record<StatementType, number>;
}

interface ProgressBarProps {
  label: string;
  value: number;
  max: number;
  color: string;
  trackColor: string;
  delay: string;
}

function ProgressBar({ label, value, max, color, trackColor, delay }: ProgressBarProps) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div>
      <div className="flex justify-between mb-1">
        <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{label}</span>
        <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-primary)" }}>
          {pct.toFixed(0)}%
        </span>
      </div>
      <div style={{ height: "7px", borderRadius: "4px", backgroundColor: trackColor, overflow: "hidden" }}>
        <div
          style={{
            height: "100%",
            borderRadius: "4px",
            backgroundColor: color,
            width: `${pct}%`,
            animation: `progressFill 0.8s ease-out ${delay} both`,
          }}
        />
      </div>
    </div>
  );
}

interface CardProps {
  title: string;
  mainValue: string;
  statusLabel: string;
  statusColor: string;
  statusDot: string;
  bar1Label: string;
  bar1Value: number;
  bar1Max: number;
  bar1Color: string;
  bar2Label: string;
  bar2Value: number;
  bar2Max: number;
  bar2Color: string;
  delay: string;
}

function PerformanceCard({
  title, mainValue, statusLabel, statusColor, statusDot,
  bar1Label, bar1Value, bar1Max, bar1Color,
  bar2Label, bar2Value, bar2Max, bar2Color,
  delay,
}: CardProps) {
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
      <div className="flex items-center justify-between mb-3">
        <p style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>{title}</p>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      </div>

      {/* Main metric */}
      <div className="flex items-end gap-2 mb-4 max-lg:flex-wrap">
        <span style={{ fontSize: "28px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.05em", lineHeight: 1 }}>
          {mainValue}
        </span>
        <div className="flex items-center gap-1 mb-0.5">
          <div style={{ width: "6px", height: "6px", borderRadius: "50%", backgroundColor: statusDot }} />
          <span style={{ fontSize: "11px", fontWeight: 500, color: statusColor }}>{statusLabel}</span>
        </div>
      </div>

      {/* Progress bars */}
      <div className="flex flex-col gap-3">
        <ProgressBar
          label={bar1Label}
          value={bar1Value}
          max={bar1Max}
          color={bar1Color}
          trackColor="rgba(54,183,107,0.12)"
          delay={`${parseFloat(delay) + 0.2}s`}
        />
        <ProgressBar
          label={bar2Label}
          value={bar2Value}
          max={bar2Max}
          color={bar2Color}
          trackColor="rgba(244,161,58,0.12)"
          delay={`${parseFloat(delay) + 0.3}s`}
        />
      </div>
    </div>
  );
}

export default function PerformanceRow({ totalSpend, bySource }: Props) {
  // Spendwise tracks spending only, so there is no income to rate savings
  // against. What the two cards answer instead is where the money came from:
  // borrowed on the card, or paid out of funds already held.
  const ownFunds = bySource.wallet + bySource.cash;
  const share = (value: number) => (totalSpend > 0 ? (value / totalSpend) * 100 : 0);

  const fmtPct = (v: number) => `${Math.max(0, v).toFixed(0)}%`;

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
      <div className="grid grid-cols-2 gap-4 mb-5">
        <PerformanceCard
          title="Credit Card"
          mainValue={fmtPct(share(bySource.credit_card))}
          statusLabel="Borrowed"
          statusColor="#36B76B"
          statusDot="#36B76B"
          bar1Label="Credit Card"
          bar1Value={bySource.credit_card}
          bar1Max={Math.max(totalSpend, 1)}
          bar1Color="#36B76B"
          bar2Label="Wallet & Cash"
          bar2Value={ownFunds}
          bar2Max={Math.max(totalSpend, 1)}
          bar2Color="#F4A13A"
          delay="0.25s"
        />
        <PerformanceCard
          title="Own Funds"
          mainValue={fmtPct(share(ownFunds))}
          statusLabel="Wallet & cash"
          statusColor="#F4A13A"
          statusDot="#F4A13A"
          bar1Label="Wallet"
          bar1Value={bySource.wallet}
          bar1Max={Math.max(totalSpend, 1)}
          bar1Color="#36B76B"
          bar2Label="Cash"
          bar2Value={bySource.cash}
          bar2Max={Math.max(totalSpend, 1)}
          bar2Color="#F4A13A"
          delay="0.3s"
        />
      </div>
    </>
  );
}
