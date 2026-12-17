ALTER TABLE due_payment_allocations
    ADD COLUMN round_off_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    ADD CONSTRAINT chk_due_payment_round_off CHECK (
        round_off_amount BETWEEN -0.50 AND 0.50
        AND (due_invoice_id IS NOT NULL OR round_off_amount = 0)
    );
