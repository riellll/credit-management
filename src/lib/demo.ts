/**
 * Demo mode configuration.
 *
 * Demo visitors get a private, throwaway sandbox instead of signing in with
 * Google: a real user row flagged `isDemo`, seeded with sample transactions,
 * deleted by cron once `demoExpiresAt` passes. The session itself is minted by
 * better-auth's `anonymous` plugin (see lib/auth.ts) rather than by hand, so
 * the cookie's name, `__Secure-` prefix and signature are always whatever this
 * deployment's config implies — getting that wrong only shows up in production,
 * where the prefix appears and a hand-rolled cookie silently stops matching.
 *
 * Everything here is pure config with no database access, so it can be imported
 * from anywhere — including middleware — without pulling in Mongoose.
 */

/**
 * Reserved by RFC 2606 and guaranteed never to resolve, so a demo address can
 * never receive mail. That matters because the renewal-reminder cron emails
 * whatever address it finds on a user; a non-routable domain is a second line
 * of defence behind demo users never having a Payment row at all.
 */
export const DEMO_EMAIL_DOMAIN = 'demo.invalid';

/** Shown in the sidebar and the sandbox banner. */
export const DEMO_USER_NAME = 'Demo User';

/**
 * `min` matters for the ceilings below: with a minimum of 1, setting a cap to
 * 0 is treated as invalid and falls back to the permissive default, so an
 * operator trying to shut something off silently gets 200 or 300 instead. A
 * limit must be allowed to be zero; a duration must not.
 */
function intFromEnv(raw: string | undefined, fallback: number, min = 1): number {
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isInteger(parsed) && parsed >= min ? parsed : fallback;
}

/**
 * Kill switch. Off unless explicitly enabled, so a deployment that hasn't been
 * configured for demo mode can't accidentally expose sandbox creation — and so
 * turning it off is an env change rather than a deploy.
 */
export function demoEnabled(): boolean {
  return process.env.DEMO_MODE_ENABLED === 'true';
}

/** How long a sandbox stays usable before the cleanup sweep can delete it. */
export function demoTtlHours(): number {
  return intFromEnv(process.env.DEMO_TTL_HOURS, 24);
}

/** Ceiling on concurrent un-expired sandboxes, so storage can't run away. */
export function demoMaxActiveUsers(): number {
  return intFromEnv(process.env.DEMO_MAX_ACTIVE_USERS, 200, 0);
}

/**
 * Total AI messages all demo sandboxes combined may send per day.
 *
 * The per-sandbox limit alone is not a spend cap: someone who can create N
 * sandboxes gets N times that allowance. This is the number that actually
 * bounds the Anthropic bill. With DEMO_AI_PROVIDER=gemini there is no bill,
 * but keep it at or below the Gemini key's daily request limit so visitors
 * hear "used up for today" from us rather than "busy" from Google.
 */
export function demoGlobalChatDailyCap(): number {
  return intFromEnv(process.env.DEMO_GLOBAL_CHAT_DAILY_CAP, 300, 0);
}

/**
 * Which model answers demo sandboxes: 'gemini' (needs GEMINI_API_KEY) or
 * 'claude'. Anything else means Claude, so the switch is opt-in and an unset
 * or mistyped value changes nothing. Real accounts are always on Claude.
 */
export function demoChatProvider(): 'claude' | 'gemini' {
  return process.env.DEMO_AI_PROVIDER?.trim().toLowerCase() === 'gemini' ? 'gemini' : 'claude';
}

/** The single ChatUsage key every demo sandbox increments in common. */
export const DEMO_GLOBAL_USAGE_KEY = '__demo_global__';

/** Expiry for a sandbox created now. */
export function demoExpiryFrom(now: Date = new Date()): Date {
  return new Date(now.getTime() + demoTtlHours() * 60 * 60 * 1000);
}

/** Whole hours left before a sandbox expires, floored at 0. */
export function demoHoursRemaining(expiresAt: Date | string, now: Date = new Date()): number {
  const expiry = typeof expiresAt === 'string' ? new Date(expiresAt) : expiresAt;
  const ms = expiry.getTime() - now.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / (60 * 60 * 1000));
}
