-- Separate immutable original archive from the JPEG display derivative.
begin;
set local lock_timeout='5s';
alter table asoom_operations.intake_uploads
 add column original_archive_path text references public.media_archive(path),
 add column archived_path text references public.media_archive(path);
commit;
