insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('timegap-media','timegap-media',false,52428800,array['video/mp4','video/webm'])
on conflict(id) do nothing;
create policy timegap_read_media on storage.objects for select to authenticated
using(bucket_id='timegap-media' and public.tg_storage_read(name));
create policy timegap_upload_media on storage.objects for insert to authenticated
with check(bucket_id='timegap-media' and public.tg_storage_write(name));
