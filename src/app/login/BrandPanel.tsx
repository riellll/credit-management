import { BarChart3, ShieldCheck, Tag, Zap } from "lucide-react";
import BrandLogo from "@/components/BrandLogo";
import SpendingPreview from "./SpendingPreview";

const FEATURES = [
  { icon: Zap, label: "Auto-parse statements" },
  { icon: BarChart3, label: "Track spending" },
  { icon: Tag, label: "Category insights" },
  { icon: ShieldCheck, label: "Private to your account" },
];

/** Decorative green waves behind the panel's content. */
function Backdrop() {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      <svg className="absolute top-0 right-0 h-[240px] w-[210px]" viewBox="0 0 210 240" fill="none">
        <defs>
          <linearGradient id="login-blob" x1="0" y1="0" x2="0.7" y2="1">
            <stop offset="0" stopColor="#36B76B" stopOpacity="0.28" />
            <stop offset="1" stopColor="#36B76B" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d="M45 0C-10 75 0 150 75 210C120 246 180 240 210 225V0Z" fill="url(#login-blob)" />
      </svg>
      <svg
        className="absolute bottom-0 left-0 h-[52%] w-full"
        viewBox="0 0 850 480"
        preserveAspectRatio="none"
        fill="none"
      >
        <defs>
          <linearGradient id="login-wave" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#36B76B" stopOpacity="0.6" />
            <stop offset="0.65" stopColor="#36B76B" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="login-wave-edge" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#4ADE80" />
            <stop offset="0.45" stopColor="#4ADE80" stopOpacity="0.15" />
            <stop offset="1" stopColor="#4ADE80" />
          </linearGradient>
        </defs>
        <path
          d="M0 195C130 185 180 295 300 295C480 295 640 60 850 15V480H0Z"
          fill="url(#login-wave)"
        />
        <path
          d="M0 195C130 185 180 295 300 295C480 295 640 60 850 15"
          stroke="url(#login-wave-edge)"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}

/**
 * The login page's brand side. Carries its own `dark` class so the theme tokens
 * inside it resolve to their dark values whichever theme the visitor uses.
 */
export default function BrandPanel() {
  return (
    <aside className="dark relative hidden flex-col overflow-hidden bg-[#04121C] px-10 py-10 lg:flex xl:px-16">
      <Backdrop />

      <div className="relative mx-auto w-full max-w-[540px]">
        <BrandLogo />
      </div>

      <div className="relative mx-auto flex w-full max-w-[540px] flex-1 flex-col justify-center py-10">
        <h2
          className="text-[40px] font-bold leading-[1.12] tracking-tight xl:text-[48px]"
          style={{ color: "var(--text-primary)" }}
        >
          See where your{" "}
          <span className="block bg-gradient-to-b from-[#5EEA94] to-[#36B76B] bg-clip-text pb-1 text-transparent">
            money went
          </span>
        </h2>
        <p className="mt-3 mb-8 text-[16px] leading-relaxed text-pretty" style={{ color: "var(--text-medium)" }}>
          Upload a card or e-wallet statement as a PDF or CSV. Spendwise reads every purchase and
          charts your spending by month, category and source.
        </p>
        <SpendingPreview />
      </div>

      <ul className="relative mx-auto grid w-full max-w-[600px] grid-cols-2 gap-y-4 xl:grid-cols-4 xl:divide-x xl:divide-white/15">
        {FEATURES.map(({ icon: Icon, label }) => (
          <li key={label} className="flex items-center gap-3 xl:justify-center xl:px-3">
            <Icon className="h-6 w-6 shrink-0 text-[#4ADE80]" strokeWidth={1.75} aria-hidden="true" />
            <span className="text-[13px] leading-snug xl:max-w-[84px]" style={{ color: "var(--text-primary)" }}>
              {label}
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
