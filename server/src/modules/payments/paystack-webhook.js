
import { Router } from 'express';
import { verifyWebhookSignature } from './paystack.js';
import { verifyPaystackPayment } from './service.js';

const router = Router();

/**
 * Paystack webhook endpoint.
 * Mounted at /api/payments/paystack.
 */
router.post('/webhook', async (req, res) => {
  const signature = req.get('Paystack-Signature');
  const legacySignature = req.get('X-Paystack-Signature');

  if (
    !verifyWebhookSignature(
      req.rawBody,
      signature,
      legacySignature
    )
  ) {
    return res.status(401).json({
      error: 'Invalid webhook signature.',
    });
  }

  const event = req.body;

  if (!event || event.event !== 'charge.success') {
    return res.status(200).json({
      received: true,
      ignored: true,
    });
  }

  const reference = event.data?.reference;

  if (typeof reference !== 'string' || !reference.trim()) {
    return res.status(400).json({
      error: 'Missing payment reference.',
    });
  }

  try {
    // Verify independently with Paystack before settling the payment.
    const outcome = await verifyPaystackPayment(reference, 'webhook');

    if (outcome.ignored === 'unknown') {
      console.warn('Paystack webhook received for an unknown reference.');
    }

    return res.status(200).json({ received: true });
  } catch (err) {
    console.error('Paystack webhook processing failed:', err.message);

    return res.status(500).json({
      error: 'Webhook processing failed.',
    });
  }
});

export default router;
