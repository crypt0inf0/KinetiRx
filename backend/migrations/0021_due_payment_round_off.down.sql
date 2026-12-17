ALTER TABLE due_payment_allocations
    DROP CONSTRAINT IF EXISTS chk_due_payment_round_off,
    DROP COLUMN IF EXISTS round_off_amount;
