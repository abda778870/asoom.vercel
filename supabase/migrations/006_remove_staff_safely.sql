begin;
-- Logical removal: keep historical actor FKs and Auth identity, never cascade business data.
alter table public.profiles add column deleted_at timestamptz;
alter table public.profiles add constraint removed_staff_cannot_login check (deleted_at is null or (not active and role='staff'));

create function public.delete_staff(target_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor public.profiles; target public.profiles;
begin
 -- Same lock as role delegation: removal cannot race an admin promotion.
 lock table public.profiles in share row exclusive mode;
 select * into actor from profiles where id=auth.uid();
 if actor.id is null or actor.role<>'admin' or not actor.active or actor.deleted_at is not null then raise exception 'حذف الموظفين لإدارة النظام الفعّالة فقط';end if;
 if target_id is null or target_id=actor.id then raise exception 'لا يمكنك حذف حسابك الحالي';end if;
 select * into target from profiles where id=target_id;
 if target.id is null then raise exception 'حساب الموظف غير موجود';end if;
 if target.role<>'staff' then raise exception 'لا يمكن حذف أدمن؛ أزيلي إدارة النظام عنه أولاً';end if;
 if target.deleted_at is not null then return jsonb_build_object('ok',true);end if;
 update profiles set active=false,deleted_at=now(),permissions='{"add":false,"payment":false,"delete":false,"profit":false,"workAdmin":false}'::jsonb where id=target_id;
 delete from email_onboarding_challenges where user_id=target_id;
 insert into activities(actor,text,kind) values(actor.id,'حذفت من فريق العمل: ' || target.name || ' (@' || target.username || ') مع حفظ سجلاته السابقة','system');
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.delete_staff(uuid) from public,anon;
grant execute on function public.delete_staff(uuid) to authenticated;

create or replace function public.load_app() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb; can_profit boolean; result jsonb;
begin
 me:=my_profile();can_profit:=me->>'role'='admin' or coalesce((me->'permissions'->>'workAdmin')::boolean,false) or coalesce((me->'permissions'->>'profit')::boolean,false);
 select jsonb_build_object(
  'customers',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'city',c.city,'tag',c.tag) order by c.created_at desc) from customers c),'[]'::jsonb),
  'departments',coalesce((select jsonb_agg(to_jsonb(d) order by d.name) from departments d),'[]'::jsonb),
  'orders',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'customerId',o.customer_id,'departmentId',o.department_id,'product',o.product,'details',o.details,'batch',o.batch,'quantity',o.quantity,'total',o.total,'cost',case when can_profit then o.cost else null end,'currency',o.currency,'status',o.status,'paymentMethod',o.payment_method,'image',o.image,'createdAt',o.created_at,'createdBy',coalesce(o.original_actor_name,p.name)) order by o.created_at desc) from orders o join profiles p on p.id=o.created_by),'[]'::jsonb),
  'payments',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'orderId',x.order_id,'amount',x.amount,'receipt',x.receipt,'createdAt',x.created_at,'createdBy',coalesce(x.original_actor_name,p.name)) order by x.created_at desc) from payments x join profiles p on p.id=x.created_by),'[]'::jsonb),
  'expenses',case when can_profit then coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'amount',e.amount,'currency',e.currency,'createdAt',e.created_at,'createdBy',coalesce(e.original_actor_name,p.name)) order by e.created_at desc) from expenses e join profiles p on p.id=e.created_by),'[]'::jsonb) else '[]'::jsonb end,
  'activities',coalesce((select jsonb_agg(a.item order by a.created_at desc) from (select jsonb_build_object('id',x.id,'text',x.text,'user',coalesce(x.original_actor_name,p.name),'kind',x.kind,'createdAt',x.created_at) item,x.created_at from activities x join profiles p on p.id=x.actor order by x.created_at desc limit 1000) a),'[]'::jsonb),
  'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'username',p.username,'role',p.role,'permissions',p.permissions,'active',p.active) order by p.created_at) from profiles p where p.deleted_at is null and (me->>'role'='admin' or p.id=auth.uid())),'[]'::jsonb)
 ) into result;
 return jsonb_build_object('data',result,'profile',me);
end $$;

commit;
