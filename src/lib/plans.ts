/**
 * Plan definitions for the Pro pass.
 *
 * Pro is a one-time payment that grants PRO_DURATION_DAYS of access rather than
 * a recurring subscription — PayMongo doesn't auto-charge GCash, so instead of
 * billing on a schedule, a payment just moves `expires_at` forward and the user
 * pays again to extend it. Renewing early stacks on top of remaining time
 * rather than resetting it (see markCheckoutPaid in payment.service.ts).
 */

/**
 * `demo` is a throwaway sandbox, not a purchase. It gets Pro's *features* so
 * the app is worth looking at, but its own much smaller AI allowance — and it
 * is deliberately a third plan rather than a fake `paid` Payment row, so the
 * billing collection stays a truthful record of money that actually moved.
 */
export type PlanId = 'free' | 'pro' | 'demo';

/** True for plans that unlock Pro-gated features, however they got there. */
export function hasProFeatures(plan: PlanId): boolean {
  return plan !== 'free';
}

/** How long one Pro payment lasts. */
export const PRO_DURATION_DAYS = 365;

export type ChatLimits = {
  daily: number;
  monthly: number;
};

export const CHAT_LIMITS: Record<PlanId, ChatLimits> = {
  free: { daily: 10, monthly: 100 },
  pro: { daily: 200, monthly: 3000 },
  // Enough to show the assistant off, small enough that a sandbox is never
  // worth farming for API access. The monthly figure is nominal — a sandbox is
  // deleted long before it could reach it.
  demo: { daily: 10, monthly: 60 },
};

/**
 * Price in integer centavos — PayMongo takes no decimals (39900 = PHP 399.00).
 *
 * The default is the real list price, not a placeholder: a missing env var
 * should charge the right amount rather than silently fall back to an old one.
 * The override exists so staging can charge the PHP 100 minimum instead.
 */
function proPriceCentavos(): number {
  const raw = process.env.PAYMONGO_PRO_PRICE_CENTAVOS;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 39900;
}

export const PRO_PLAN = {
  id: 'pro' as const,
  name: 'Spendwise Pro',
  description: `${PRO_DURATION_DAYS}-day Pro pass — higher AI assistant limits. Pay again anytime to extend it.`,
  currency: 'PHP',
  get amount(): number {
    return proPriceCentavos();
  },
} as const;

/** Formats integer centavos for display, e.g. 49900 -> "₱499.00". */
export function formatCentavos(centavos: number, currency = 'PHP'): string {
  const symbol = currency === 'PHP' ? '₱' : '';
  return `${symbol}${(centavos / 100).toFixed(2)}`;
}
