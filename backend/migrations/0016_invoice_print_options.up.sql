ALTER TABLE invoice_config
    ADD COLUMN invoice_title TEXT NOT NULL DEFAULT 'TAX INVOICE / CASH MEMO',
    ADD COLUMN show_invoice_title BOOLEAN,
    ADD COLUMN show_terms BOOLEAN NOT NULL DEFAULT true;

UPDATE invoice_config
SET show_invoice_title = btrim(gst) <> '';

ALTER TABLE invoice_config
    ALTER COLUMN show_invoice_title SET DEFAULT false,
    ALTER COLUMN show_invoice_title SET NOT NULL;