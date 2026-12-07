
import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';

const cfg = env.paystack;
const BASE_URL = 'https://api.paystack.co';
const SIGNATURE_TOLERANCE_SECONDS = 300;

/** Ensures Paystack is deliberately enabled and server credentials are configured. */
function assertConfigured() {
  if (!cfg.enabled || !cfg.secretKey) {
    throw new AppError(
      503,
      'PAYSTACK_UNAVAILABLE',
      'Paystack payments are temporarily unavailable.'
    );
  }
}

/** Makes an authenticated Paystack API request. */
async function request(path, options = {}) {
  assertConfigured();

  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...options.headers,
    },
    signal: AbortSignal.timeout(20000),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok || data.status !== true) {
    const message = String(data.message || 'Paystack request failed');
    console.error(`Paystack API error (${res.status}):`, message);
    throw new Error('Paystack could not process the request.');
  }

  return data.data;
}

/** Initializes a hosted Paystack checkout. */
export async function initializeTransaction({
  email,
  amount,
  reference,
  callbackUrl,
  metadata = {},
}) {
  if (!email || !Number.isSafeInteger(Number(amount)) || Number(amount) <= 0) {
    throw new AppError(400, 'INVALID_PAYMENT', 'Invalid payment details.');
  }

  const data = await request('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email,
      amount: Math.round(Number(amount) * 100),
      currency: 'KES',
      reference,
      callback_url: callbackUrl,
      metadata,
    }),
  });

  if (!data.authorization_url || !data.reference) {
    throw new Error('Paystack returned an incomplete checkout response.');
  }

  return {
    authorizationUrl: data.authorization_url,
    reference: data.reference,
    accessCode: data.access_code,
  };
}

/** Verifies a transaction directly with Paystack. */
export async function verifyTransaction(reference) {
  if (!reference || typeof reference !== 'string') {
    throw new AppError(400, 'INVALID_REFERENCE', 'Invalid payment reference.');
  }

  const data = await request(
    `/transaction/verify/${encodeURIComponent(reference)}`
  );

  return {
    id: String(data.id),
    reference: data.reference,
    status: data.status,
    amount: Number(data.amount),
    currency: data.currency,
    paidAt: data.paid_at || null,
    gatewayResponse: data.gateway_response || '',
    raw: data,
  };
}

/**
 * Verifies the modern Paystack-Signature header.
 * Supports multiple v1 signatures during signing-secret rotation.
 */
function verifyModernSignature(rawBody, signatureHeader) {
  if (!Buffer.isBuffer(rawBody) || typeof signatureHeader !== 'string') {
    return false;
  }

  let timestamp = null;
  const signatures = [];

  for (const part of signatureHeader.split(',')) {
    const separator = part.indexOf('=');

    if (separator === -1) continue;

    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (key === 't') {
      if (timestamp !== null || !/^[0-9]+$/.test(value)) {
        return false;
      }

      timestamp = Number(value);
    } else if (key === 'v1') {
      const colon = value.indexOf(':');

      if (colon !== -1) {
        signatures.push({
          keyId: value.slice(0, colon),
          signature: value.slice(colon + 1),
        });
      }
    }
  }

  if (
    timestamp === null ||
    !Number.isSafeInteger(timestamp) ||
    signatures.length === 0
  ) {
    return false;
  }

  const now = Math.floor(Date.now() / 1000);

  if (Math.abs(now - timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }

  const expected = crypto
    .createHmac('sha512', cfg.webhookSecret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();

  let matched = false;

  for (const entry of signatures) {
    if (!/^[0-9a-f]{128}$/.test(entry.signature)) continue;

    const supplied = Buffer.from(entry.signature, 'hex');

    if (
      supplied.length === expected.length &&
      crypto.timingSafeEqual(expected, supplied)
    ) {
      matched = true;
    }
  }

  return matched;
}

/**
 * Supports the deprecated X-Paystack-Signature while migrating
 * to Paystack's modern webhook signing secret.
 */
function verifyLegacySignature(rawBody, signatureHeader) {
  if (
    !Buffer.isBuffer(rawBody) ||
    !cfg.secretKey ||
    typeof signatureHeader !== 'string' ||
    !/^[0-9a-f]{128}$/i.test(signatureHeader)
  ) {
    return false;
  }

  const expected = crypto
    .createHmac('sha512', cfg.secretKey)
    .update(rawBody)
    .digest();

  const supplied = Buffer.from(signatureHeader, 'hex');

  return (
    supplied.length === expected.length &&
    crypto.timingSafeEqual(expected, supplied)
  );
}

/** Validates either the modern or legacy Paystack webhook signature. */
export function verifyWebhookSignature(
  rawBody,
  signatureHeader,
  legacySignatureHeader
) {
  if (!Buffer.isBuffer(rawBody)) return false;

  if (signatureHeader && cfg.webhookSecret) {
    return verifyModernSignature(rawBody, signatureHeader);
  }

  return verifyLegacySignature(rawBody, legacySignatureHeader);
}
