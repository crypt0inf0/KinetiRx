DROP INDEX IF EXISTS idx_due_payment_allocations_installment;

ALTER TABLE due_payment_allocations
    DROP CONSTRAINT IF EXISTS chk_due_payment_installment_bill_number,
    DROP COLUMN IF EXISTS bill_no,
    DROP COLUMN IF EXISTS installment_no;

DROP SEQUENCE IF EXISTS sales_invoice_number_seq;
