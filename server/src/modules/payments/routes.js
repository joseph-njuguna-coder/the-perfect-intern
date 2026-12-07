
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { db } from '../../config/db.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler, AppError } from '../../utils/errors.js';
import { normaliseKenyanPhone } from '../../utils/phone.js';
import { limitsOff } from '../../middleware/rateLimit.js';
import {
  initiate,
  statusFor,
  shape,
  verifyPaystackPayment,
} from './service.js';

const router = Router();

router.use(requireAuth, requireRole('intern'));

const payLimiter = rateLimit({
  skip: limitsOff,
  windowMs: 10 * 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many payment attempts. Please wait a few minutes.',
    },
  },
});

const idParam = z.object({
  id: z.coerce.number().int().positive(),
});

const initSchema = z.object({
  provider: z.enum(['mpesa', 'paystack']).default('mpesa'),
  phone: z.string().trim().optional(),
}).superRefine((value, ctx) => {
  if (value.provider === 'mpesa') {
    const normalized = normaliseKenyanPhone(value.phone || '');

    if (!normalized) {
      ctx.addIssue({
        code: 'custom',
        path: ['phone'],
        message: 'Enter the Safaricom number to pay with, e.g. 0712345678',
      });
    }
  }
});

const referenceSchema = z.object({
  reference: z.string().trim().min(1).max(150),
});

// Initiate either an M-Pesa or Paystack payment.
router.post(
  '/initiate',
  payLimiter,
  validate(initSchema),
  asyncHandler(async (req, res) => {
    const phone = req.body.provider === 'mpesa'
      ? normaliseKenyanPhone(req.body.phone)
      : null;

    const out = await initiate(
      req.user,
      {
        provider: req.body.provider,
        phone,
      },
      req.ip
    );

    res.status(out.resumed ? 200 : 201).json(out);
  })
);

// Verify a Paystack reference after checkout.
// The server independently verifies the transaction with Paystack.
router.post(
  '/verify-paystack',
  payLimiter,
  validate(referenceSchema),
  asyncHandler(async (req, res) => {
    const payment = await db('payments')
      .where({
        user_id: req.user.id,
        provider: 'paystack',
        provider_reference: req.body.reference,
      })
      .first();

    if (!payment) {
      throw new AppError(404, 'NOT_FOUND', 'Payment not found.');
    }

    const result = await verifyPaystackPayment(
      req.body.reference,
      'customer_return',
      req.ip
    );

    const updatedPayment = result.payment ||
      await db('payments').where({ id: payment.id }).first();

    res.json({
      ...result,
      payment: shape(updatedPayment),
    });
  })
);

// List the signed-in user's payments.
router.get('/', asyncHandler(async (req, res) => {
  const rows = await db('payments')
    .where({ user_id: req.user.id })
    .orderBy('id', 'desc')
    .limit(50);

  res.json({ items: rows.map(shape) });
}));

// Check payment status.
router.get(
  '/:id/status',
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    res.json(await statusFor(req.user, req.params.id));
  })
);

// Retrieve a successful payment receipt.
router.get(
  '/:id/receipt',
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    const payment = await db('payments')
      .where({
        id: req.params.id,
        user_id: req.user.id,
      })
      .first();

    if (!payment || payment.status !== 'success') {
      throw new AppError(404, 'NOT_FOUND', 'Receipt not found.');
    }

    res.json({
      receipt: {
        ...shape(payment),
        payer: {
          name: req.user.full_name,
          email: req.user.email,
        },
        description: 'Application access activation (one-time fee)',
        note: 'Payment activates application access. It does not guarantee an interview, placement or employment.',
      },
    });
  })
);

export default router;
