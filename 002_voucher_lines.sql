CREATE TABLE voucher_lines (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text, company_id text NOT NULL, voucher_id text NOT NULL,
 line_number integer NOT NULL, item_id text NOT NULL, warehouse_id text NOT NULL,
 quantity numeric(20,6) NOT NULL CHECK(quantity>=0), rate numeric(20,6) NOT NULL CHECK(rate>=0),
 discount numeric(9,4) NOT NULL DEFAULT 0 CHECK(discount>=0 AND discount<=100), tax_id text,
 tax_inclusive boolean NOT NULL DEFAULT false, batch text NOT NULL DEFAULT '', expiry date,
 UNIQUE(company_id,voucher_id,line_number),
 FOREIGN KEY(company_id,voucher_id) REFERENCES vouchers(company_id,id),
 FOREIGN KEY(company_id,item_id) REFERENCES stock_items(company_id,id),
 FOREIGN KEY(company_id,warehouse_id) REFERENCES warehouses(company_id,id),
 FOREIGN KEY(company_id,tax_id) REFERENCES tax_codes(company_id,id)
);
