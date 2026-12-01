-- Client record fields used by every document (consignee block of quotations, invoices, customs invoice,
-- packing lists, portal profile): NIT, address, city/state, website, logo, tags. Safe to re-run.
-- Re-asserts the columns from 2026-08-07 / 2026-06-22 / 2026-10-03 in case any is missing in this database
-- (when one is missing, the client form drops NIT/address silently and documents print without them).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS rut_nit  text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS website  text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS address  text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS city     text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS state    text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS logo_url text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS tags     text[] DEFAULT '{}';
NOTIFY pgrst, 'reload schema';
