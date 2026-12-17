ALTER TABLE invoice_config
    ADD COLUMN review_bill_before_checkout BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN enabled_printer_formats TEXT[] NOT NULL
        DEFAULT ARRAY['thermal_80mm', 'thermal_58mm', 'a4']::TEXT[];
