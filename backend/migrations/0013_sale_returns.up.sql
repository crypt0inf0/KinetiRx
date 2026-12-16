ALTER TABLE sales_history
    ADD COLUMN return_of_sale_id TEXT REFERENCES sales_history(id) ON DELETE RESTRICT,
    ADD COLUMN return_of_invoice_no TEXT,
    ADD COLUMN discount_amount NUMERIC(14,2);

CREATE INDEX idx_sales_history_return_of_sale_id
    ON sales_history (return_of_sale_id);
