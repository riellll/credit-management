import crypto from 'crypto';

/**
 * Thin PayMongo REST client.
 *
 * Auth is HTTP Basic with the secret key as the username and an empty password.
 * The secret key must never reach the browser — everything here is server-only.
 */

const PAYMONGO_API_BASE = 'https://api.paymongo.com';

/**
 * PayMongo recommends v2 for new integrations ("future features are only
 * supported on v2"). v2 defers Payment Intent creation until the customer picks
 * a method, so the confirmation signal is `checkout_session.payment.paid`
 * rather than a Payment Intent status.
 */
const CHECKOUT_SESSIONS_PATH = '/v2/checkout_sessions';

/** Tolerance for the webhook signature timestamp, to bound replay attempts. */
const SIGNATURE_TOLERANCE_SECONDS = 300;

function secretKey(): string {
  const key = process.env.PAYMONGO_SECRET_KEY;
  if (!key) {
    throw new Error('PAYMONGO_SECRET_KEY is not set');
  }
  return key;
}

/**
 * True when the configured key is a live key, so we know which signature field
 * to check and which payments count toward a plan.
 *
 * Deliberately does not throw on a missing key: read paths (billing status,
 * plan lookup) must still work on an install where PayMongo is not configured
 * yet, and an absent key can only mean test mode. Only outbound API calls,
 * which go through secretKey(), require the key to be present.
 */
export function isLiveMode(): boolean {
  return (process.env.PAYMONGO_SECRET_KEY ?? '').startsWith('sk_live');
}

type PayMongoErrorDetail = { code?: string; detail?: string };

async function paymongoRequest<T>(
  path: string,
  body: unknown,
  idempotencyKey?: string
): Promise<T> {
  const auth = Buffer.from(`${secretKey()}:`).toString('base64');

  const headers: Record<string, string> = {
    Authorization: `Basic ${auth}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  // Guards against double-charging if a request is retried after a timeout.
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  const res = await fetch(`${PAYMONGO_API_BASE}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const text = await res.text();

  if (!res.ok) {
    let detail = text;
    try {
      const parsed = JSON.parse(text) as { errors?: PayMongoErrorDetail[] };
      if (parsed.errors?.length) {
        detail = parsed.errors.map((e) => e.detail ?? e.code ?? '').filter(Boolean).join('; ');
      }
    } catch {
      // Non-JSON error body — fall back to the raw text.
    }
    throw new Error(`PayMongo ${res.status}: ${detail || 'request failed'}`);
  }

  return JSON.parse(text) as T;
}

export type LineItem = {
  name: string;
  /** Integer centavos: 49900 = PHP 499.00. */
  amount: number;
  currency: string;
  quantity: number;
  description?: string;
};

export type CreateCheckoutSessionInput = {
  lineItems: LineItem[];
  paymentMethodTypes: string[];
  successUrl: string;
  cancelUrl: string;
  description: string;
  referenceNumber: string;
  customerEmail?: string;
  metadata?: Record<string, string>;
  idempotencyKey?: string;
};

type CheckoutSessionResponse = {
  data: {
    id: string;
    attributes: {
      checkout_url: string;
      livemode?: boolean;
    };
  };
};

export type CheckoutSession = {
  id: string;
  checkoutUrl: string;
  livemode: boolean;
};

export async function createCheckoutSession(
  input: CreateCheckoutSessionInput
): Promise<CheckoutSession> {
  const payload = {
    data: {
      attributes: {
        line_items: input.lineItems.map((item) => ({
          name: item.name,
          amount: item.amount,
          currency: item.currency,
          quantity: item.quantity,
          ...(item.description ? { description: item.description } : {}),
        })),
        payment_method_types: input.paymentMethodTypes,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        description: input.description,
        reference_number: input.referenceNumber,
        send_email_receipt: true,
        show_description: true,
        show_line_items: true,
        ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
    },
  };

  const res = await paymongoRequest<CheckoutSessionResponse>(
    CHECKOUT_SESSIONS_PATH,
    payload,
    input.idempotencyKey
  );

  return {
    id: res.data.id,
    checkoutUrl: res.data.attributes.checkout_url,
    livemode: res.data.attributes.livemode ?? isLiveMode(),
  };
}

/**
 * Verifies the `Paymongo-Signature` header.
 *
 * The header carries three comma-separated fields: `t` (unix timestamp),
 * `te` (test-mode signature) and `li` (live-mode signature). The signed value
 * is `${t}.${rawBody}` hashed with HMAC-SHA256 under the *webhook* secret
 * (distinct from the API secret key).
 *
 * `rawBody` must be the exact bytes PayMongo sent — re-serializing parsed JSON
 * changes the hash and rejects legitimate requests.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  live = isLiveMode()
): boolean {
  if (!signatureHeader || !webhookSecret) return false;

  const parts = signatureHeader.split(',').reduce<Record<string, string>>((acc, part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      acc[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
    return acc;
  }, {});

  const timestamp = parts.t;
  const provided = live ? parts.li : parts.te;
  if (!timestamp || !provided) return false;

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > SIGNATURE_TOLERANCE_SECONDS) return false;

  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  // timingSafeEqual throws on length mismatch, so screen for that first.
  if (expectedBuf.length !== providedBuf.length) return false;

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
