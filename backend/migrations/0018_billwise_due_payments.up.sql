ALTER TABLE sales_history
    ADD COLUMN patient_ref TEXT;

CREATE TABLE patient_due_legacy (
    patient_ref       TEXT PRIMARY KEY,
    opening_balance   NUMERIC(14,2) NOT NULL CHECK (opening_balance >= 0),
    remaining_balance NUMERIC(14,2) NOT NULL CHECK (remaining_balance >= 0),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO patient_due_legacy (patient_ref, opening_balance, remaining_balance)
SELECT id, due, due
FROM patients_due
WHERE due > 0;

CREATE TABLE due_invoices (
    id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    sale_id         TEXT NOT NULL UNIQUE REFERENCES sales_history(id) ON DELETE RESTRICT,
    patient_ref     TEXT NOT NULL,
    invoice_no      TEXT NOT NULL DEFAULT '',
    invoice_date    TEXT NOT NULL,
    original_amount NUMERIC(14,2) NOT NULL CHECK (original_amount > 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_due_invoices_patient_ref ON due_invoices (patient_ref, created_at DESC);

CREATE TABLE due_payments (
    id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    patient_ref  TEXT NOT NULL,
    method       TEXT NOT NULL,
    amount       NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    employee_id  TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE due_payment_allocations (
    id                 BIGSERIAL PRIMARY KEY,
    payment_id         TEXT NOT NULL REFERENCES due_payments(id) ON DELETE RESTRICT,
    due_invoice_id     TEXT REFERENCES due_invoices(id) ON DELETE RESTRICT,
    legacy_patient_ref TEXT REFERENCES patient_due_legacy(patient_ref) ON DELETE RESTRICT,
    amount             NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    CONSTRAINT chk_due_payment_allocation_target CHECK (
        (due_invoice_id IS NOT NULL AND legacy_patient_ref IS NULL) OR
        (due_invoice_id IS NULL AND legacy_patient_ref IS NOT NULL)
    )
);

CREATE INDEX idx_due_payment_allocations_invoice ON due_payment_allocations (due_invoice_id);
CREATE INDEX idx_due_payment_allocations_payment ON due_payment_allocations (payment_id);
