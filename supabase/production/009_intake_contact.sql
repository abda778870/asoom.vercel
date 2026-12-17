-- Only on the private intake relation. Retain submitted contact on rollback.
begin;
set local lock_timeout='5s';
alter table asoom_operations.intake_requests add column submitted_contact jsonb
 check (submitted_contact is null or (jsonb_typeof(submitted_contact)='object' and octet_length(submitted_contact::text)<=1024));
commit;
