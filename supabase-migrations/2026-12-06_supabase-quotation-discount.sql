-- Some clients get a discount on top of the normal pricing. Mirrors the
-- existing commission columns, but subtracts instead of adding, and (unlike
-- commission) is always shown — a discount has no "hide it from the client"
-- use case the way a markup commission does, so there's no show_discount
-- toggle, just a type + value.
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS discount_type text CHECK (discount_type IN ('percentage', 'fixed'));
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS discount_value numeric(12,2);
