begin;
-- Keep historical actor IDs/names and Auth identities. Only non-deleted profiles reserve a login name.
-- This also releases names removed before this migration; disabled (not deleted) accounts keep theirs.
alter table public.profiles drop constraint profiles_username_key;
drop index public.profiles_username_ci;
create unique index profiles_username_ci on public.profiles(lower(username)) where deleted_at is null;

create function public.staff_usernames_ready() returns boolean language sql stable set search_path=public,pg_temp as $$select true$$;
revoke all on function public.staff_usernames_ready() from public,anon;
grant execute on function public.staff_usernames_ready() to authenticated,service_role;
commit;
