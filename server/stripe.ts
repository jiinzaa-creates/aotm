/**
 * Stripe Checkout: hosted sessions and webhook signature checks.
 *
 * Card data never touches this server. The server builds a Checkout Session
 * from its own price catalog and redirects the browser to Stripe's hosted page.
 * The only grant path is the signed webhook in `game/store.ts`.
 *
 * Keys live in environment variables only. They are never written to files,
 * logs or responses. When they are absent the store says payments are not yet
 * enabled and every checkout is refused.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';
import { HttpError } from './http.ts';
import type { StripeProduct } from './content/monetization.ts';

export function paymentsEnabled(): boolean {
  return Boolean(config.stripeSecretKey && config.stripeWebhookSecret);
}

export interface CheckoutSessionInput {
  product: StripeProduct;
  accountId: string;
  sessionIdHint?: string;
  season?: string;
  successUrl: string;
  cancelUrl: string;
}

/**
 * Verifies a Stripe webhook signature header against the raw request body.
 * Format: `t=<unix seconds>,v1=<hex>[,v1=<hex>...]`. Any one matching v1 is
 * accepted; the timestamp must be inside the tolerance window to stop replays.
 */
export function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  nowMs = Date.now(),
  toleranceSec = 300,
): boolean {
  if (!secret || !signatureHeader) return false;
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of signatureHeader.split(',')) {
    const [key, value] = part.trim().split('=');
    if (!key || !value) continue;
    if (key === 't') timestamp = Number(value);
    else if (key === 'v1') signatures.push(value);
  }
  if (timestamp === null || !Number.isFinite(timestamp) || signatures.length === 0) return false;
  if (Math.abs(nowMs / 1000 - timestamp) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  for (const signature of signatures) {
    const actualBuffer = Buffer.from(signature, 'utf8');
    if (actualBuffer.length !== expectedBuffer.length) continue;
    if (timingSafeEqual(actualBuffer, expectedBuffer)) return true;
  }
  return false;
}

/** Builds the signature header a test (or Stripe) would send. */
export function stripeSignatureHeader(rawBody: string, secret: string, atMs = Date.now()): string {
  const timestamp = Math.floor(atMs / 1000);
  const signature = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

export async function createStripeCheckoutSession(input: CheckoutSessionInput): Promise<{ id: string; url: string }> {
  const key = config.stripeSecretKey;
  if (!key || !config.stripeWebhookSecret) {
    throw new HttpError(503, 'Payments are not enabled yet. No charge can be made and nothing is granted.', 'payments_disabled');
  }
  const { product } = input;
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('success_url', input.successUrl);
  params.set('cancel_url', input.cancelUrl);
  params.set('client_reference_id', input.accountId);
  params.set('line_items[0][quantity]', '1');
  params.set('line_items[0][price_data][currency]', product.currency.toLowerCase());
  params.set('line_items[0][price_data][unit_amount]', String(product.amountCents));
  params.set('line_items[0][price_data][product_data][name]', product.name);
  params.set('line_items[0][price_data][product_data][description]', product.description);
  params.set('metadata[account_id]', input.accountId);
  params.set('metadata[product_id]', product.id);
  if (input.season) params.set('metadata[season_id]', input.season);
  if (input.sessionIdHint) params.set('metadata[checkout_hint]', input.sessionIdHint);

  let res: Response;
  try {
    res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HttpError(502, 'Stripe could not be reached. Try again in a moment.', 'stripe_unreachable');
  }
  if (!res.ok) {
    throw new HttpError(502, 'Stripe refused to start the checkout. Try again in a moment.', 'stripe_error');
  }
  const data = (await res.json()) as { id?: string; url?: string };
  if (!data.id || !data.url) {
    throw new HttpError(502, 'Stripe returned an incomplete checkout session.', 'stripe_error');
  }
  return { id: data.id, url: data.url };
}
