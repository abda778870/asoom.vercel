begin;
-- Extend the existing private encrypted integration store; preserve the Telegram row.
alter table public.integration_settings drop constraint integration_settings_id_check;
alter table public.integration_settings add constraint integration_settings_id_check check(id in ('telegram','smtp'));
-- Existing RLS and service_role-only grants remain unchanged. No browser access to secrets.
-- Explicit readiness probe so the UI detects a missing 007 before asking for credentials.
create function public.email_settings_ready() returns boolean language sql stable set search_path=public,pg_temp as $$ select true $$;
revoke all on function public.email_settings_ready() from public,anon,authenticated;
grant execute on function public.email_settings_ready() to service_role;
commit;
