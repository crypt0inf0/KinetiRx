CREATE SEQUENCE sales_invoice_number_seq START WITH 1;

SELECT setval(
    'sales_invoice_number_seq',
    GREATEST(
        COALESCE((
            SELECT MAX(
                substring(
                    COALESCE(NULLIF(invoice_no, ''), NULLIF(inv, ''))
                    FROM '^INV-([0-9]+)$'
                )::BIGINT
            )
            FROM sales_history
            WHERE COALESCE(NULLIF(invoice_no, ''), NULLIF(inv, '')) ~ '^INV-[0-9]+$'
        ), 0) + 1,
        1
    ),
    false
);

ALTER TABLE due_payment_allocations
    ADD COLUMN installment_no INTEGER,
    ADD COLUMN bill_no TEXT;

WITH numbered_allocations AS (
    SELECT
        allocation.id,
        row_number() OVER (
            PARTITION BY allocation.due_invoice_id
            ORDER BY payment.created_at, allocation.id
        ) AS installment_no,
        COALESCE(NULLIF(invoice.invoice_no, ''), 'INV-' || invoice.id) AS invoice_no
    FROM due_payment_allocations allocation
    JOIN due_payments payment ON payment.id = allocation.payment_id
    JOIN due_invoices invoice ON invoice.id = allocation.due_invoice_id
    WHERE allocation.due_invoice_id IS NOT NULL
)
UPDATE due_payment_allocations allocation
SET
    installment_no = numbered.installment_no::INTEGER,
    bill_no = numbered.invoice_no || '-' || numbered.installment_no
FROM numbered_allocations numbered
WHERE allocation.id = numbered.id;

ALTER TABLE due_payment_allocations
    ADD CONSTRAINT chk_due_payment_installment_bill_number CHECK (
        (due_invoice_id IS NOT NULL AND installment_no > 0 AND bill_no IS NOT NULL AND bill_no <> '')
        OR
        (due_invoice_id IS NULL AND installment_no IS NULL AND bill_no IS NULL)
    );

CREATE UNIQUE INDEX idx_due_payment_allocations_installment
    ON due_payment_allocations (due_invoice_id, installment_no)
    WHERE due_invoice_id IS NOT NULL;
