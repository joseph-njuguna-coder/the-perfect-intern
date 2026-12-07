
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
process.env.SESSION_SECRET = 'test-session-secret-for-unit-tests';
process.env.PAYSTACK_ENABLED = 'false';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_unit_test_key';
process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_unit_test_signing_secret';

const { verifyWebhookSignature } = await import(
  '../server/src/modules/payments/paystack.js'
);

const rawBody = Buffer.from(
  JSON.stringify({
    event: 'charge.success',
    data: { reference: 'TPI-test-123', amount: 19900 },
  })
);

function modernSignature(body, secret, timestamp) {
  const digest = crypto
    .createHmac('sha512', secret)
    .update(`${timestamp}.`)
    .update(body)
    .digest('hex');

  return `t=${timestamp},v1=key1:${digest}`;
}

function legacySignature(body, secret) {
  return crypto.createHmac('sha512', secret).update(body).digest('hex');
}

test('accepts a valid modern Paystack webhook signature', () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = modernSignature(
    rawBody,
    process.env.PAYSTACK_WEBHOOK_SECRET,
    timestamp
  );

  assert.equal(verifyWebhookSignature(rawBody, signature, null), true);
});

test('rejects a modern signature when the body has been changed', () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = modernSignature(
    rawBody,
    process.env.PAYSTACK_WEBHOOK_SECRET,
    timestamp
  );

  assert.equal(
    verifyWebhookSignature(Buffer.from('modified body'), signature, null),
    false
  );
});

test('rejects an expired modern webhook signature', () => {
  const timestamp = Math.floor(Date.now() / 1000) - 600;
  const signature = modernSignature(
    rawBody,
    process.env.PAYSTACK_WEBHOOK_SECRET,
    timestamp
  );

  assert.equal(verifyWebhookSignature(rawBody, signature, null), false);
});

test('rejects malformed modern signature headers', () => {
  assert.equal(verifyWebhookSignature(rawBody, 'invalid-header', null), false);
  assert.equal(
    verifyWebhookSignature(rawBody, 't=abc,v1=key1:invalid', null),
    false
  );
});

test('accepts a valid legacy Paystack webhook signature', () => {
  const signature = legacySignature(
    rawBody,
    process.env.PAYSTACK_SECRET_KEY
  );

  assert.equal(verifyWebhookSignature(rawBody, null, signature), true);
});

test('rejects an invalid legacy webhook signature', () => {
  assert.equal(
    verifyWebhookSignature(rawBody, null, 'a'.repeat(128)),
    false
  );
});

test('rejects a non-Buffer webhook body', () => {
  assert.equal(verifyWebhookSignature('not a buffer', 'anything', null), false);
});
