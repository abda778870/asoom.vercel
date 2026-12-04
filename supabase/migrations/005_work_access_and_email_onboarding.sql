begin;
-- Business administration is a staff capability, never a system admin role.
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
  'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'username',p.username,'role',p.role,'permissions',p.permissions,'active',p.active) order by p.created_at) from profiles p where me->>'role'='admin' or p.id=auth.uid()),'[]'::jsonb)
 ) into result;
 return jsonb_build_object('data',result,'profile',me);
end $$;

create or replace function public.app_command(action text,payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb; admin boolean; business_admin boolean; can_add boolean; can_pay boolean; can_delete boolean;
 new_id uuid; target orders; value numeric; already_paid numeric; msg text; activity_kind text:='system'; image_path text; affected integer;
begin
 me:=my_profile();admin:=me->>'role'='admin';business_admin:=admin or coalesce((me->'permissions'->>'workAdmin')::boolean,false);
 can_add:=business_admin or coalesce((me->'permissions'->>'add')::boolean,false);
 can_pay:=business_admin or coalesce((me->'permissions'->>'payment')::boolean,false);
 can_delete:=business_admin or coalesce((me->'permissions'->>'delete')::boolean,false);
 if action in ('order','editOrder','customer','status','batch') and not can_add then raise exception 'لا توجد صلاحية لإضافة أو تعديل الطلبات'; end if;
 if action='payment' and not can_pay then raise exception 'لا توجد صلاحية لتسجيل دفعة';end if;
 if action in ('deleteOrder','deleteImage') and not can_delete then raise exception 'لا توجد صلاحية للحذف';end if;
 if action='staff' and not admin then raise exception 'إدارة الموظفين لإدارة النظام فقط';end if;
 if action in ('expense','department','deleteDepartment') and not business_admin then raise exception 'هذه العملية تتطلب صلاحيات العمل الكاملة';end if;
 -- Storage paths are owned by the actor and may not point at arbitrary URLs / other staff uploads.
 if action in ('order','payment') then
  image_path:=nullif(case when action='order' then payload->>'image' else payload->>'receipt' end,'');
  if image_path is not null and (image_path !~ ('^' || auth.uid()::text || '/[0-9a-f-]+\.jpg$') or not exists(select 1 from media_archive where path=image_path and status='sent' and file_id is not null and purpose='attachment')) then raise exception 'مرجع صورة غير صالح';end if;
 end if;
 case action
 when 'order' then
  value:=round(coalesce((payload->>'initialPaid')::numeric,0),2);
  if value<0 or value>(payload->>'total')::numeric or value='NaN'::numeric then raise exception 'راجع المبلغ المدفوع';end if;
  if value>0 and not can_pay then raise exception 'ليس لديك صلاحية لتسجيل دفعة أولى';end if;
  if payload->>'paymentMethod'='full' and value<>(payload->>'total')::numeric then raise exception 'الدفع الكامل يتطلب تحصيل الإجمالي';end if;
  if payload->>'paymentMethod'='delivery' and value<>0 then raise exception 'الدفع عند الاستلام لا يتضمن دفعة أولى';end if;
  insert into orders(id,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,image,created_by)
  values(coalesce(nullif(payload->>'id','')::uuid,gen_random_uuid()),(payload->>'customerId')::uuid,(payload->>'departmentId')::uuid,trim(payload->>'product'),coalesce(payload->>'details',''),coalesce(payload->>'batch',''),(payload->>'quantity')::integer,(payload->>'total')::numeric,case when business_admin then (payload->>'cost')::numeric else null end,payload->>'currency',payload->>'status',payload->>'paymentMethod',image_path,auth.uid()) returning * into target;
  if value>0 then insert into payments(order_id,amount,created_by) values(target.id,value,auth.uid());end if;
  msg:='أضافت طلباً جديداً #AS-'||target.number;activity_kind:='order';new_id:=target.id;
 when 'editOrder' then
  select * into target from orders where id=(payload->>'id')::uuid for update;
  if not found then raise exception 'الطلب غير موجود';end if;
  select coalesce(sum(amount),0) into already_paid from payments where order_id=target.id;
  if (payload->>'total')::numeric<already_paid then raise exception 'الإجمالي أقل من المبلغ المدفوع';end if;
  if already_paid>0 and payload->>'currency'<>target.currency then raise exception 'لا يمكن تغيير العملة بعد تسجيل دفعة';end if;
  update orders set product=trim(payload->>'product'),details=coalesce(payload->>'details',''),batch=coalesce(payload->>'batch',''),quantity=(payload->>'quantity')::integer,total=(payload->>'total')::numeric,currency=payload->>'currency',cost=case when business_admin then (payload->>'cost')::numeric else cost end where id=target.id;
  msg:='عدّلت تفاصيل الطلب #AS-'||target.number;
 when 'customer' then
  new_id:=coalesce(nullif(payload->>'id','')::uuid,gen_random_uuid());
  insert into customers(id,name,phone,city,tag) values(new_id,trim(payload->>'name'),payload->>'phone',coalesce(payload->>'city',''),payload->>'tag') on conflict(id) do update set name=excluded.name,phone=excluded.phone,city=excluded.city,tag=excluded.tag;
  msg:='حفظت بيانات العميل '||(payload->>'name');
 when 'payment' then
  -- Row lock serializes concurrent payments; an overpayment cannot race this check.
  select * into target from orders where id=(payload->>'orderId')::uuid for update;
  if not found then raise exception 'الطلب غير موجود';end if;
  if target.status='cancelled' then raise exception 'لا يمكن تسجيل دفعة لطلب ملغي';end if;
  select coalesce(sum(amount),0) into already_paid from payments where order_id=target.id;
  value:=round((payload->>'amount')::numeric,2);
  if value is null or value<=0 or value>target.total-already_paid or value='NaN'::numeric then raise exception 'راجع مبلغ الدفعة والمتبقي';end if;
  insert into payments(order_id,amount,receipt,created_by) values(target.id,value,image_path,auth.uid()) returning id into new_id;
  msg:='سجّلت دفعة للطلب #AS-'||target.number;activity_kind:='payment';
 when 'expense' then
  insert into expenses(title,amount,currency,created_by) values(trim(payload->>'title'),(payload->>'amount')::numeric,payload->>'currency',auth.uid()) returning id into new_id;
  msg:='سجّلت مصروف '||(payload->>'title');
 when 'status' then
  update orders set status=payload->>'status' where id=(payload->>'id')::uuid;
  if not found then raise exception 'الطلب غير موجود';end if;
  msg:='حدّثت حالة طلب إلى '||(payload->>'status');
 when 'batch' then
  if length(trim(coalesce(payload->>'batch','')))=0 then raise exception 'رقم الدفعة مطلوب';end if;
  update orders set status=payload->>'status' where batch=payload->>'batch' and department_id=(payload->>'departmentId')::uuid;
  get diagnostics affected=row_count;
  if affected=0 then raise exception 'الدفعة غير موجودة';end if;
  msg:='حدّثت الدفعة '||(payload->>'batch')||' ('||affected||' طلبات)';
 when 'deleteOrder' then
  insert into media_gc(path) select image from orders where id=(payload->>'id')::uuid and image is not null union select receipt from payments where order_id=(payload->>'id')::uuid and receipt is not null on conflict do nothing;
  delete from orders where id=(payload->>'id')::uuid returning number into value;
  if not found then raise exception 'الطلب غير موجود';end if;
  msg:='حذفت الطلب #AS-'||value;
 when 'deleteImage' then
  select * into target from orders where id=(payload->>'id')::uuid for update;
  if not found then raise exception 'الطلب غير موجود';end if;
  select coalesce(sum(amount),0) into already_paid from payments where order_id=target.id;
  if already_paid<target.total then raise exception 'حذف الصور متاح بعد اكتمال السداد فقط';end if;
  if exists(select 1 from media_archive where status='pending' and (path=target.image or path in(select receipt from payments where order_id=target.id))) then raise exception 'انتظري اكتمال أرشفة الصور على تليجرام قبل حذفها';end if;
  insert into media_gc(path) select target.image where target.image is not null union select receipt from payments where order_id=target.id and receipt is not null on conflict do nothing;
  update orders set image=null where id=target.id;
  update payments set receipt=null where order_id=target.id;
  msg:='حذفت صور الطلب #AS-'||target.number||' مع بقاء الفاتورة';
 when 'department' then
  new_id:=coalesce(nullif(payload->>'id','')::uuid,gen_random_uuid());
  insert into departments(id,name,kind) values(new_id,trim(payload->>'name'),payload->>'kind') on conflict(id) do update set name=excluded.name,kind=excluded.kind;
  msg:='حفظت القسم '||(payload->>'name');
 when 'deleteDepartment' then
  delete from departments where id=(payload->>'id')::uuid;
  if not found then raise exception 'القسم غير موجود';end if;
  msg:='حذفت قسماً';
 when 'staff' then
  if jsonb_typeof(payload->'permissions')<>'object' or exists(select 1 from jsonb_each(payload->'permissions') p where p.key not in ('add','payment','delete','profit','workAdmin') or jsonb_typeof(p.value)<>'boolean') then raise exception 'صلاحيات غير صالحة';end if;
  update profiles set permissions=jsonb_build_object('add',coalesce((payload->'permissions'->>'add')::boolean,false),'payment',coalesce((payload->'permissions'->>'payment')::boolean,false),'delete',coalesce((payload->'permissions'->>'delete')::boolean,false),'profit',coalesce((payload->'permissions'->>'profit')::boolean,false),'workAdmin',coalesce((payload->'permissions'->>'workAdmin')::boolean,false)),active=(payload->>'active')::boolean where id=(payload->>'id')::uuid and role='staff';
  if not found then raise exception 'حساب الموظفة غير موجود';end if;
  msg:='حدّثت صلاحيات وتفعيل موظفة';
 else raise exception 'عملية غير معروفة';
 end case;
 insert into activities(text,actor,kind) values(msg,auth.uid(),activity_kind);
 return jsonb_build_object('ok',true,'id',new_id);
end $$;


-- Private, short-lived verification challenges for adding the first real email to username accounts.
create table public.email_onboarding_challenges (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 challenge_id uuid not null unique,
 email text not null check(length(email) between 3 and 254),
 code_hash text not null check(code_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz not null,
 attempts integer not null default 0,
 consumed boolean not null default false
);
alter table public.email_onboarding_challenges enable row level security;
revoke all on public.email_onboarding_challenges from public,anon,authenticated;
grant select,insert,update,delete on public.email_onboarding_challenges to service_role;
create function public.start_email_onboarding(uid uuid, challenge uuid, address text, digest text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not exists(select 1 from profiles p join auth.users u on u.id=p.id where p.id=uid and p.active and u.email like '%@staff.asoom.internal') then raise exception 'الحساب ليس مؤهلاً لإضافة البريد الأول';end if;
 insert into email_onboarding_challenges(user_id,challenge_id,email,code_hash,expires_at)
 values(uid,challenge,address,digest,now()+interval '10 minutes')
 on conflict(user_id) do update set challenge_id=excluded.challenge_id,email=excluded.email,code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0,consumed=false
 where not email_onboarding_challenges.consumed and email_onboarding_challenges.expires_at <= now()+interval '9 minutes';
 if not found then raise exception 'انتظري دقيقة قبل إعادة إرسال الرمز؛ إذا تأكد البريد فأعيدي تحميل الحساب';end if;
end $$;
create function public.consume_email_onboarding(uid uuid, challenge uuid, digest text) returns text
language plpgsql security definer set search_path=public,pg_temp as $$
declare item email_onboarding_challenges;
begin
 select * into item from email_onboarding_challenges where user_id=uid for update;
 if item.user_id is null or item.challenge_id is distinct from challenge or item.consumed or item.expires_at<=now() or item.attempts>=5 then return null;end if;
 update email_onboarding_challenges set attempts=attempts+1 where user_id=uid;
 if item.code_hash is distinct from digest then return null;end if;
 if not exists(select 1 from profiles p join auth.users u on u.id=p.id where p.id=uid and p.active and u.email like '%@staff.asoom.internal') then return null;end if;
 update email_onboarding_challenges set consumed=true where user_id=uid;
 return item.email;
end $$;
revoke all on function public.start_email_onboarding(uuid,uuid,text,text),public.consume_email_onboarding(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.start_email_onboarding(uuid,uuid,text,text),public.consume_email_onboarding(uuid,uuid,text) to service_role;
commit;
