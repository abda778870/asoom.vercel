begin;
-- Only active admins can delegate the actual admin role. No email/account ownership changes.
create function public.set_team_role(target_id uuid, new_role text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor public.profiles; target public.profiles;
begin
 lock table public.profiles in share row exclusive mode;
 select * into actor from profiles where id=auth.uid();
 if actor.id is null or actor.role<>'admin' or not actor.active then raise exception 'هذه العملية للأدمن الفعّال فقط';end if;
 if new_role is null or new_role not in ('admin','staff') then raise exception 'دور غير صالح';end if;
 if target_id is null or target_id=actor.id then raise exception 'لا يمكنك تغيير دور حسابك بهذه العملية';end if;
 select * into target from profiles where id=target_id;
 if target.id is null then raise exception 'الحساب غير موجود';end if;
 if new_role='admin' and not target.active then raise exception 'فعّلي الحساب قبل منحه دور الأدمن';end if;
 if target.role=new_role then return jsonb_build_object('ok',true);end if;
 if target.role='admin' and not exists(select 1 from profiles where role='admin' and active and id<>target_id) then raise exception 'لا يمكن إزالة آخر أدمن فعّال';end if;
 update profiles set role=new_role,permissions=case when new_role='admin' then '{"add":true,"payment":true,"delete":true,"profit":true}'::jsonb else permissions end where id=target_id;
 insert into activities(actor,text,kind) values(actor.id,case when new_role='admin' then 'منحت صلاحية أدمن كاملة إلى ' else 'حوّلت إلى حساب موظفة: ' end || target.name,'system');
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.set_team_role(uuid,text) from public,anon;
grant execute on function public.set_team_role(uuid,text) to authenticated;
commit;
