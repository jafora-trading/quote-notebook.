ALTER TABLE voucher_lines ADD COLUMN tax_rate numeric(9,4) NOT NULL DEFAULT 0;
ALTER TABLE voucher_lines ADD COLUMN net_amount numeric(20,2) NOT NULL DEFAULT 0;
ALTER TABLE voucher_lines ADD COLUMN tax_amount numeric(20,2) NOT NULL DEFAULT 0;
ALTER TABLE voucher_lines ADD COLUMN cost_amount numeric(20,2) NOT NULL DEFAULT 0;
