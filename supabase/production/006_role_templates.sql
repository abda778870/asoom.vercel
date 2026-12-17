-- Additive, independent of 005. Remove UI first and revoke function execute on rollback.
begin;
create table public.staff_role_templates(
 id uuid primary key default gen_random_uuid(),
 name text unique not null check(length(name) between 1 and 60 and name !~ '[[:cntrl:]]'),
 permissions jsonb not null,
 created_by uuid not null,
 created_at timestamptz not null default now()
);
alter table public.staff_role_templates enable row level security;
revoke all on public.staff_role_templates from public,anon,authenticated;

-- Immutable permission snapshots. Applying one never promotes, activates or creates a user.
create function public.staff_roles(action text,payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
 role_row public.staff_role_templates;
 target public.profiles;
 perms jsonb:=payload->'permissions';
begin
 if action is distinct from 'list' then perform pg_advisory_xact_lock(731904822); end if;
 if public.my_profile()->>'role' is distinct from 'admin' then
   raise exception 'إدارة القوالب للأدمن فقط';
 end if;
 if action='save' then
   if jsonb_typeof(payload->'name') is distinct from 'string'
   or jsonb_typeof(perms) is distinct from 'object'
   or not (perms ?& array['add','payment','delete','profit','workAdmin'])
   or exists(select 1 from jsonb_each(perms) p where p.key not in ('add','payment','delete','profit','workAdmin') or jsonb_typeof(p.value)<>'boolean')
   then raise exception 'صلاحيات غير صالحة'; end if;
   insert into public.staff_role_templates(name,permissions,created_by)
   values(btrim(payload->>'name'),perms,auth.uid()) returning * into role_row;
   insert into public.activities(actor,kind,text) values(auth.uid(),'system','إنشاء قالب صلاحيات '||role_row.name);
 elsif action='apply' then
   select * into strict role_row from public.staff_role_templates where id=(payload->>'template')::uuid;
   select * into strict target from public.profiles where id=(payload->>'target')::uuid
      and role='staff' and deleted_at is null for update;
   if target.permissions is distinct from payload->'previous' then
      raise exception 'تغيّرت صلاحيات الحساب. حدّثي الصفحة قبل المتابعة';
   end if;
   update public.profiles set permissions=role_row.permissions where id=target.id;
   insert into public.activities(actor,kind,text) values(auth.uid(),'system',
     'تطبيق قالب '||role_row.name||' على @'||target.username);
 elsif action is distinct from 'list' then raise exception 'عملية غير معروفة';
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'permissions',permissions) order by name) from public.staff_role_templates),'[]'::jsonb);
end $$;
revoke all on function public.staff_roles(text,jsonb) from public,anon;
grant execute on function public.staff_roles(text,jsonb) to authenticated;
commit;
