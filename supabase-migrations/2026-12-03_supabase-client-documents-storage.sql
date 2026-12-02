-- Storage for client documents (BL, certificates, packing lists… uploaded by staff for the client to download).
-- No earlier migration creates this bucket or its policies, so on a database where it was made by hand,
-- staff uploads fail with "new row violates row-level security policy". Same pattern as the other buckets.
-- Safe to re-run. Existing bucket settings are left untouched.
INSERT INTO storage.buckets (id, name, public)
VALUES ('client-documents', 'client-documents', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "allow_auth_upload_client_documents" ON storage.objects;
CREATE POLICY "allow_auth_upload_client_documents" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'client-documents');

DROP POLICY IF EXISTS "allow_auth_update_client_documents" ON storage.objects;
CREATE POLICY "allow_auth_update_client_documents" ON storage.objects
  FOR UPDATE TO authenticated USING (bucket_id = 'client-documents') WITH CHECK (bucket_id = 'client-documents');

DROP POLICY IF EXISTS "allow_auth_delete_client_documents" ON storage.objects;
CREATE POLICY "allow_auth_delete_client_documents" ON storage.objects
  FOR DELETE TO authenticated USING (bucket_id = 'client-documents');

-- the portal opens files by their public URL
DROP POLICY IF EXISTS "allow_public_read_client_documents" ON storage.objects;
CREATE POLICY "allow_public_read_client_documents" ON storage.objects
  FOR SELECT TO public USING (bucket_id = 'client-documents');
