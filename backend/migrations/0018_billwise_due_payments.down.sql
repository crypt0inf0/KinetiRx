DROP TABLE IF EXISTS due_payment_allocations;
DROP TABLE IF EXISTS due_payments;
DROP TABLE IF EXISTS due_invoices;
DROP TABLE IF EXISTS patient_due_legacy;

ALTER TABLE sales_history
    DROP COLUMN IF EXISTS patient_ref;
