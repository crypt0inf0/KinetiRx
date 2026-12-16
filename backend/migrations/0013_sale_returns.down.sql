DROP INDEX IF EXISTS idx_sales_history_return_of_sale_id;

ALTER TABLE sales_history
    DROP COLUMN IF EXISTS return_of_sale_id,
    DROP COLUMN IF EXISTS return_of_invoice_no,
    DROP COLUMN IF EXISTS discount_amount;
