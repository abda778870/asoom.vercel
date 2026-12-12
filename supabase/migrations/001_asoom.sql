-- Run once in Supabase SQL Editor. All monetary writes happen in transactional RPCs.
begin;
create table public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 name text not null check(length(name) between 1 and 100),
 username text not null unique check(username ~ '^[a-zA-Z0-9_]{3,32}$'),
 role text not null default 'staff' check(role in ('admin','staff')),
 permissions jsonb not null default '{"add":true,"payment":true,"delete":false,"profit":false}',
 active boolean not null default true,
 created_at timestamptz not null default now()
);
create unique index profiles_username_ci on public.profiles(lower(username));
create table public.customers (
 id uuid primary key default gen_random_uuid(),name text not null check(length(trim(name)) between 1 and 100),
 phone text not null check(phone ~ '^\+?[0-9]{9,18}$'),city text not null default '' check(length(city)<=200),
 tag text not null default 'trusted' check(tag in ('trusted','deposit','prepaid')),created_at timestamptz not null default now()
);
create table public.departments (id uuid primary key default gen_random_uuid(),name text not null check(length(trim(name)) between 1 and 100),kind text not null default 'other' check(kind in ('fashion','phone','other')));
insert into public.departments(name,kind) values ('شي إن','fashion'),('وكالة الجوالات','phone');
create table public.orders (
 id uuid primary key default gen_random_uuid(),number bigint generated always as identity (start with 1001) unique,
 customer_id uuid not null references public.customers(id),department_id uuid not null references public.departments(id),
 product text not null check(length(trim(product)) between 1 and 160),details text not null default '' check(length(details)<=3000),
 batch text not null default '' check(length(batch)<=60),quantity integer not null check(quantity between 1 and 10000),
 total numeric(14,2) not null check(total>0 and total<100000000000),cost numeric(14,2) check(cost>=0 and cost<100000000000),
 currency text not null check(currency in ('SAR','YER','USD')),
 status text not null default 'pending' check(status in ('pending','shipping','completed','cancelled')),
 payment_method text not null check(payment_method in ('full','deposit','delivery')),image text,
 created_at timestamptz not null default now(),created_by uuid not null references public.profiles(id)
);
create table public.payments (
 id uuid primary key default gen_random_uuid(),order_id uuid not null references public.orders(id) on delete cascade,
 amount numeric(14,2) not null check(amount>0 and amount<100000000000),receipt text,
 created_at timestamptz not null default now(),created_by uuid not null references public.profiles(id)
);
create table public.expenses (
 id uuid primary key default gen_random_uuid(),title text not null check(length(trim(title)) between 1 and 200),amount numeric(14,2) not null check(amount>0 and amount<100000000000),
 currency text not null check(currency in ('SAR','YER','USD')),created_at timestamptz not null default now(),created_by uuid not null references public.profiles(id)
);
create table public.activities (id uuid primary key default gen_random_uuid(),text text not null,actor uuid not null references public.profiles(id),kind text not null check(kind in ('order','payment','system')),created_at timestamptz not null default now());
create index orders_customer on public.orders(customer_id);
create index orders_department_batch on public.orders(department_id,batch);
create index orders_date on public.orders(created_at desc);
create index payments_order on public.payments(order_id);
create index activity_date on public.activities(created_at desc);
-- Private durable archive queue. Contains a storage path until sent; no public access.
create table public.media_archive (id uuid primary key default gen_random_uuid(),path text not null unique,caption text not null,status text not null default 'pending' check(status in ('pending','sent')),attempts integer not null default 0,created_at timestamptz not null default now());

alter table public.profiles enable row level security;
alter table public.customers enable row level security;
alter table public.departments enable row level security;
alter table public.orders enable row level security;
alter table public.payments enable row level security;
alter table public.expenses enable row level security;
alter table public.activities enable row level security;
alter table public.media_archive enable row level security;
-- No browser table grants. Even cost columns cannot be read directly by staff.
revoke all on public.profiles,public.customers,public.departments,public.orders,public.payments,public.expenses,public.activities,public.media_archive from anon,authenticated;
grant all on public.profiles,public.customers,public.departments,public.orders,public.payments,public.expenses,public.activities,public.media_archive to service_role;
grant usage,select on all sequences in schema public to service_role;

-- Queues keep deletion retryable without losing references on Storage failures.
create table public.media_gc(path text primary key,created_at timestamptz not null default now());
alter table public.media_gc enable row level security;
revoke all on public.media_gc from anon,authenticated;
grant all on public.media_gc to service_role;
-- Distributed login throttling (works across serverless instances).
create table public.auth_limits(key text primary key,hits integer not null default 1,reset_at timestamptz not null);
alter table public.auth_limits enable row level security;
revoke all on public.auth_limits from anon,authenticated;
grant all on public.auth_limits to service_role;
create function public.check_rate_limit(rate_key text, max_hits integer, window_seconds integer) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare n integer;
begin
 delete from auth_limits where reset_at<now()-interval '1 day';
 insert into auth_limits as l(key,hits,reset_at) values(rate_key,1,now()+make_interval(secs=>window_seconds))
 on conflict(key) do update set hits=case when l.reset_at<now() then 1 else l.hits+1 end,reset_at=case when l.reset_at<now() then now()+make_interval(secs=>window_seconds) else l.reset_at end returning hits into n;
 return n<=max_hits;
end $$;
revoke all on function public.check_rate_limit(text,integer,integer) from public,anon,authenticated;
grant execute on function public.check_rate_limit(text,integer,integer) to service_role;

create function public.my_profile() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare p profiles;
begin
 select * into p from profiles where id=auth.uid() and active;
 if not found then raise exception 'الحساب غير فعال أو غير مصرح'; end if;
 return jsonb_build_object('id',p.id,'name',p.name,'username',p.username,'role',p.role,'permissions',p.permissions,'active',p.active);
end $$;

create function public.load_app() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb; can_profit boolean; result jsonb;
begin
 me:=my_profile();can_profit:=me->>'role'='admin' or coalesce((me->'permissions'->>'profit')::boolean,false);
 select jsonb_build_object(
  'customers',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'city',c.city,'tag',c.tag) order by c.created_at desc) from customers c),'[]'::jsonb),
  'departments',coalesce((select jsonb_agg(to_jsonb(d) order by d.name) from departments d),'[]'::jsonb),
  'orders',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'customerId',o.customer_id,'departmentId',o.department_id,'product',o.product,'details',o.details,'batch',o.batch,'quantity',o.quantity,'total',o.total,'cost',case when can_profit then o.cost else null end,'currency',o.currency,'status',o.status,'paymentMethod',o.payment_method,'image',o.image,'createdAt',o.created_at,'createdBy',p.name) order by o.created_at desc) from orders o join profiles p on p.id=o.created_by),'[]'::jsonb),
  'payments',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'orderId',x.order_id,'amount',x.amount,'receipt',x.receipt,'createdAt',x.created_at,'createdBy',p.name) order by x.created_at desc) from payments x join profiles p on p.id=x.created_by),'[]'::jsonb),
  'expenses',case when can_profit then coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'amount',e.amount,'currency',e.currency,'createdAt',e.created_at,'createdBy',p.name) order by e.created_at desc) from expenses e join profiles p on p.id=e.created_by),'[]'::jsonb) else '[]'::jsonb end,
  'activities',coalesce((select jsonb_agg(a.item order by a.created_at desc) from (select jsonb_build_object('id',x.id,'text',x.text,'user',p.name,'kind',x.kind,'createdAt',x.created_at) item,x.created_at from activities x join profiles p on p.id=x.actor order by x.created_at desc limit 1000) a),'[]'::jsonb),
  'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'username',p.username,'role',p.role,'permissions',p.permissions,'active',p.active) order by p.created_at) from profiles p where me->>'role'='admin' or p.id=auth.uid()),'[]'::jsonb)
 ) into result;
 return jsonb_build_object('data',result,'profile',me);
end $$;

create function public.app_command(action text,payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb; admin boolean; can_add boolean; can_pay boolean; can_delete boolean;
 new_id uuid; target orders; value numeric; already_paid numeric; msg text; activity_kind text:='system'; image_path text; affected integer;
begin
 me:=my_profile();admin:=me->>'role'='admin';
 can_add:=admin or coalesce((me->'permissions'->>'add')::boolean,false);
 can_pay:=admin or coalesce((me->'permissions'->>'payment')::boolean,false);
 can_delete:=admin or coalesce((me->'permissions'->>'delete')::boolean,false);
 if action in ('order','editOrder','customer','status','batch') and not can_add then raise exception 'لا توجد صلاحية لإضافة أو تعديل الطلبات'; end if;
 if action='payment' and not can_pay then raise exception 'لا توجد صلاحية لتسجيل دفعة';end if;
 if action in ('deleteOrder','deleteImage') and not can_delete then raise exception 'لا توجد صلاحية للحذف';end if;
 if action in ('expense','department','deleteDepartment','staff') and not admin then raise exception 'هذه العملية للأدمن فقط';end if;
 -- Storage paths are owned by the actor and may not point at arbitrary URLs / other staff uploads.
 if action in ('order','payment') then
  image_path:=nullif(case when action='order' then payload->>'image' else payload->>'receipt' end,'');
  if image_path is not null and (image_path !~ ('^' || auth.uid()::text || '/[0-9a-f-]+\.jpg$') or not exists(select 1 from storage.objects where bucket_id='sales-media' and name=image_path)) then raise exception 'مرجع صورة غير صالح';end if;
 end if;
 case action
 when 'order' then
  value:=round(coalesce((payload->>'initialPaid')::numeric,0),2);
  if value<0 or value>(payload->>'total')::numeric or value='NaN'::numeric then raise exception 'راجع المبلغ المدفوع';end if;
  if value>0 and not can_pay then raise exception 'ليس لديك صلاحية لتسجيل دفعة أولى';end if;
  if payload->>'paymentMethod'='full' and value<>(payload->>'total')::numeric then raise exception 'الدفع الكامل يتطلب تحصيل الإجمالي';end if;
  if payload->>'paymentMethod'='delivery' and value<>0 then raise exception 'الدفع عند الاستلام لا يتضمن دفعة أولى';end if;
  insert into orders(id,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,image,created_by)
  values(coalesce(nullif(payload->>'id','')::uuid,gen_random_uuid()),(payload->>'customerId')::uuid,(payload->>'departmentId')::uuid,trim(payload->>'product'),coalesce(payload->>'details',''),coalesce(payload->>'batch',''),(payload->>'quantity')::integer,(payload->>'total')::numeric,case when admin then (payload->>'cost')::numeric else null end,payload->>'currency',payload->>'status',payload->>'paymentMethod',image_path,auth.uid()) returning * into target;
  if value>0 then insert into payments(order_id,amount,created_by) values(target.id,value,auth.uid());end if;
  msg:='أضافت طلباً جديداً #AS-'||target.number;activity_kind:='order';new_id:=target.id;
 when 'editOrder' then
  select * into target from orders where id=(payload->>'id')::uuid for update;
  if not found then raise exception 'الطلب غير موجود';end if;
  select coalesce(sum(amount),0) into already_paid from payments where order_id=target.id;
  if (payload->>'total')::numeric<already_paid then raise exception 'الإجمالي أقل من المبلغ المدفوع';end if;
  if already_paid>0 and payload->>'currency'<>target.currency then raise exception 'لا يمكن تغيير العملة بعد تسجيل دفعة';end if;
  update orders set product=trim(payload->>'product'),details=coalesce(payload->>'details',''),batch=coalesce(payload->>'batch',''),quantity=(payload->>'quantity')::integer,total=(payload->>'total')::numeric,currency=payload->>'currency',cost=case when admin then (payload->>'cost')::numeric else cost end where id=target.id;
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
  if jsonb_typeof(payload->'permissions')<>'object' or exists(select 1 from jsonb_each(payload->'permissions') p where p.key not in ('add','payment','delete','profit') or jsonb_typeof(p.value)<>'boolean') then raise exception 'صلاحيات غير صالحة';end if;
  update profiles set permissions=jsonb_build_object('add',coalesce((payload->'permissions'->>'add')::boolean,false),'payment',coalesce((payload->'permissions'->>'payment')::boolean,false),'delete',coalesce((payload->'permissions'->>'delete')::boolean,false),'profit',coalesce((payload->'permissions'->>'profit')::boolean,false)),active=(payload->>'active')::boolean where id=(payload->>'id')::uuid and role='staff';
  if not found then raise exception 'حساب الموظفة غير موجود';end if;
  msg:='حدّثت صلاحيات وتفعيل موظفة';
 else raise exception 'عملية غير معروفة';
 end case;
 insert into activities(text,actor,kind) values(msg,auth.uid(),activity_kind);
 return jsonb_build_object('ok',true,'id',new_id);
end $$;
revoke all on function public.my_profile(),public.load_app(),public.app_command(text,jsonb) from public,anon;
grant execute on function public.my_profile(),public.load_app(),public.app_command(text,jsonb) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('sales-media','sales-media',false,2097152,array['image/jpeg']) on conflict(id) do nothing;
-- Storage is accessed by server endpoints after validating active profile + permission.
-- No public bucket, no broad authenticated read/write policies.
commit;
