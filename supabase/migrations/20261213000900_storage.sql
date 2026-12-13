-- =============================================================================
-- 0009 Storage: private bucket for the company logo used on the PDF letterhead
-- and for statement PDFs shared with clients through expiring signed links.
-- Objects are stored as  <business_id>/<file name>  and only the owner of that
-- business can read or write them.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-assets', 'company-assets', false, 5242880, array['image/png', 'image/jpeg', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy company_assets_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'company-assets'
         and (storage.foldername(name))[1] = (select private.current_business_id())::text);

create policy company_assets_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'company-assets'
              and (storage.foldername(name))[1] = (select private.current_business_id())::text);

create policy company_assets_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'company-assets'
         and (storage.foldername(name))[1] = (select private.current_business_id())::text)
  with check (bucket_id = 'company-assets'
              and (storage.foldername(name))[1] = (select private.current_business_id())::text);

create policy company_assets_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'company-assets'
         and (storage.foldername(name))[1] = (select private.current_business_id())::text);
