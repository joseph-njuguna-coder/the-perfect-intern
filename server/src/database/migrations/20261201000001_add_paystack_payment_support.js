
/** Add Paystack as an alternative payment provider while preserving M-Pesa records. */
export async function up(knex) {
  await knex.raw(`
    ALTER TABLE payments
      ALTER COLUMN phone DROP NOT NULL;

    ALTER TABLE payments
      ADD COLUMN provider TEXT NOT NULL DEFAULT 'mpesa',
      ADD COLUMN provider_reference TEXT,
      ADD COLUMN provider_transaction_id TEXT,
      ADD COLUMN currency TEXT NOT NULL DEFAULT 'KES';

    ALTER TABLE payments
      ADD CONSTRAINT payments_provider_check
      CHECK (provider IN ('mpesa', 'paystack'));

    CREATE UNIQUE INDEX payments_provider_reference_unique
      ON payments (provider_reference)
      WHERE provider_reference IS NOT NULL;

    CREATE UNIQUE INDEX payments_provider_transaction_id_unique
      ON payments (provider_transaction_id)
      WHERE provider_transaction_id IS NOT NULL;
  `);
}

export async function down(knex) {
  const result = await knex('payments')
    .whereNull('phone')
    .count('* as count')
    .first();

  if (Number(result.count) > 0) {
    throw new Error(
      'Cannot roll back Paystack migration: some payments have no phone number.'
    );
  }

  await knex.raw(`
    DROP INDEX IF EXISTS payments_provider_reference_unique;
    DROP INDEX IF EXISTS payments_provider_transaction_id_unique;

    ALTER TABLE payments
      DROP CONSTRAINT IF EXISTS payments_provider_check,
      DROP COLUMN IF EXISTS provider_transaction_id,
      DROP COLUMN IF EXISTS provider_reference,
      DROP COLUMN IF EXISTS currency,
      DROP COLUMN IF EXISTS provider;

    ALTER TABLE payments
      ALTER COLUMN phone SET NOT NULL;
  `);
}
