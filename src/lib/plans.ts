/**
 * Plan definitions for the one-time Pro upgrade.
 *
 * Pro is a single, non-recurring payment: once a user has a `paid` Payment row
 * for the Pro plan, their AI chat quota moves from the free tier to the Pro
 * tier permanently. There is no renewal or expiry to track.
 */

export type PlanId = 'free' | 'pro';

export type ChatLimits = {
  daily: number;
  monthly: number;
};

export const CHAT_LIMITS: Record<PlanId, ChatLimits> = {
  free: { daily: 10, monthly: 100 },
  pro: { daily: 200, monthly: 3000 },
};

/**
 * Price in integer centavos — PayMongo takes no decimals (49900 = PHP 499.00).
 * Overridable per environment so staging can charge the PHP 100 minimum.
 */
function proPriceCentavos(): number {
  const raw = process.env.PAYMONGO_PRO_PRICE_CENTAVOS;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 49900;
}

export const PRO_PLAN = {
  id: 'pro' as const,
  name: 'Spendwise Pro',
  description: 'Lifetime upgrade — higher AI assistant limits, one payment.',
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
