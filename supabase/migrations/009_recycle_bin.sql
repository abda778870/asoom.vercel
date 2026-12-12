begin;
-- Reversible business records. Child rows keep their own deletion state so restoring
-- a parent never resurrects a payment/order that was independently trashed.
alter table public.customers add column deleted_at timestamptz, add column deleted_by uuid references public.profiles(id), add column deleted_by_name text;
create index customers_trash on public.customers(deleted_at desc) where deleted_at is not null;
alter table public.orders add column deleted_at timestamptz, add column deleted_by uuid references public.profiles(id), add column deleted_by_name text;
create index orders_trash on public.orders(deleted_at desc) where deleted_at is not null;
alter table public.payments add column deleted_at timestamptz, add column deleted_by uuid references public.profiles(id), add column deleted_by_name text;
create index payments_trash on public.payments(deleted_at desc) where deleted_at is not null;
alter table public.expenses add column deleted_at timestamptz, add column deleted_by uuid references public.profiles(id), add column deleted_by_name text;
create index expenses_trash on public.expenses(deleted_at desc) where deleted_at is not null;
alter table public.activities add column deleted_at timestamptz, add column deleted_by uuid references public.profiles(id), add column deleted_by_name text;
create index activities_trash on public.activities(deleted_at desc) where deleted_at is not null;
alter table public.activities add column is_recycle_audit boolean not null default false;
alter table public.activities add constraint recycle_audit_not_trashed check(not(is_recycle_audit and deleted_at is not null));

create function public.recycle_record(operation text, record_kind text, record_id uuid, confirmation text default '') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb; is_admin boolean; work_admin boolean; can_delete boolean; can_pay boolean; table_name text; current_row jsonb; parent orders; title text; paths text[]; order_ids uuid[]; stamp timestamptz; verb text;
begin
 perform pg_advisory_xact_lock(731904822);
 me:=my_profile(); is_admin:=me->>'role'='admin'; work_admin:=is_admin or coalesce((me->'permissions'->>'workAdmin')::boolean,false);
 can_delete:=work_admin or coalesce((me->'permissions'->>'delete')::boolean,false);
 can_pay:=work_admin or coalesce((me->'permissions'->>'payment')::boolean,false);
 if operation is null or operation not in ('trash','restore','purge') or record_kind is null or record_kind not in ('order','customer','payment','expense','activity') or record_id is null then raise exception 'عملية سلة غير صالحة';end if;
 if not can_delete or (record_kind='payment' and not can_pay) or (record_kind='expense' and not work_admin) or (record_kind='activity' and not is_admin) then raise exception 'لا توجد صلاحية لهذا السجل';end if;
 if operation='purge' and (not is_admin or confirmation is distinct from 'حذف نهائي') then raise exception 'الحذف النهائي لإدارة النظام فقط ويتطلب كتابة حذف نهائي';end if;
 -- Same lifecycle lock as app_command: payment, edit, trash, restore and purge cannot race.
 table_name:=case record_kind when 'order' then 'orders' when 'customer' then 'customers' when 'payment' then 'payments' when 'expense' then 'expenses' when 'activity' then 'activities' end;
 execute format('select to_jsonb(t) from %I t where id=$1 for update',table_name) into current_row using record_id;
 if current_row is null then raise exception 'السجل غير موجود؛ حدّثي الصفحة';end if;
 if record_kind='activity' and coalesce((current_row->>'is_recycle_audit')::boolean,false) then raise exception 'سجل حماية السلة محفوظ ولا يمكن حذفه من الواجهة';end if;
 stamp:=(current_row->>'deleted_at')::timestamptz;
 if operation='trash' and stamp is not null then raise exception 'السجل موجود في السلة بالفعل';end if;
 if operation in ('restore','purge') and stamp is null then raise exception 'السجل ليس في سلة المحذوفات';end if;
 title:=case record_kind when 'order' then '#AS-'||(current_row->>'number') when 'customer' then current_row->>'name' when 'expense' then current_row->>'title' when 'payment' then 'دفعة '||(current_row->>'amount') else left(current_row->>'text',100) end;
 if operation='restore' then
  if record_kind='order' and not exists(select 1 from customers where id=(current_row->>'customer_id')::uuid and deleted_at is null) then raise exception 'استعيدي العميل أولاً قبل استرجاع الطلب';end if;
  if record_kind='payment' then
   select * into parent from orders where id=(current_row->>'order_id')::uuid;
   if parent.id is null or parent.deleted_at is not null or not exists(select 1 from customers where id=parent.customer_id and deleted_at is null) then raise exception 'استعيدي العميل والطلب أولاً قبل استرجاع الدفعة';end if;
   if (select coalesce(sum(amount),0) from payments where order_id=parent.id and deleted_at is null)+(current_row->>'amount')::numeric>parent.total then raise exception 'لا يمكن استرجاع الدفعة لأن مجموع الدفعات سيتجاوز إجمالي الطلب';end if;
  end if;
 end if;
 if operation='trash' then
  execute format('update %I set deleted_at=now(),deleted_by=$2,deleted_by_name=$3 where id=$1',table_name) using record_id,auth.uid(),me->>'name';
 elsif operation='restore' then
  execute format('update %I set deleted_at=null,deleted_by=null,deleted_by_name=null where id=$1',table_name) using record_id;
 else
  -- Capture all paths before FK cascades/set-null. Do not remove remote Telegram documents:
  -- copies and historical backups are explicitly outside application-record erasure.
  if record_kind='customer' then select coalesce(array_agg(id),'{}'::uuid[]) into order_ids from orders where customer_id=record_id;
  elsif record_kind='order' then order_ids:=array[record_id];
  else order_ids:='{}'::uuid[];end if;
  select coalesce(array_agg(distinct path),'{}'::text[]) into paths from (
   select image path from orders where id=any(order_ids) and image is not null
   union select receipt from payments where (order_id=any(order_ids) or (record_kind='payment' and id=record_id)) and receipt is not null
   union select path from media_archive where order_id=any(order_ids)
  ) refs;
  if exists(select 1 from unnest(paths) refs(path) where not exists(select 1 from media_archive m where m.path=refs.path and m.status='sent' and m.file_id is not null)) then raise exception 'أكملي أرشفة المرفقات القديمة قبل الحذف النهائي';end if;
  if record_kind='customer' then delete from orders where id=any(order_ids);end if;
  execute format('delete from %I where id=$1',table_name) using record_id;
  insert into media_gc(path) select x from unnest(paths) x where not exists(select 1 from orders where image=x) and not exists(select 1 from payments where receipt=x) on conflict do nothing;
 end if;
 verb:=case operation when 'trash' then 'نقلت إلى السلة: ' when 'restore' then 'استرجعت من السلة: ' else 'حذفت نهائياً من السلة: ' end;
 insert into activities(text,actor,kind,is_recycle_audit) values(verb||record_kind||' '||title,auth.uid(),'system',true);
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.recycle_record(text,text,uuid,text) from public,anon;
grant execute on function public.recycle_record(text,text,uuid,text) to authenticated;

create function public.load_recycle_bin() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb; admin boolean; work_admin boolean; can_delete boolean; can_pay boolean; result jsonb;
begin
 me:=my_profile();admin:=me->>'role'='admin';work_admin:=admin or coalesce((me->'permissions'->>'workAdmin')::boolean,false);
 can_delete:=work_admin or coalesce((me->'permissions'->>'delete')::boolean,false);can_pay:=work_admin or coalesce((me->'permissions'->>'payment')::boolean,false);
 if not can_delete then return '[]'::jsonb;end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'kind',t.kind,'title',t.title,'deletedAt',t.deleted_at,'deletedBy',coalesce(t.deleted_by_name,p.name,'من النسخة المستعادة'),'amount',t.amount,'currency',t.currency,'orderCount',t.order_count,'paymentCount',t.payment_count,'blockedReason',t.blocked) order by t.deleted_at desc),'[]'::jsonb) into result from (
  select c.id,'customer'::text kind,c.name title,c.deleted_at,c.deleted_by,null::numeric amount,null::text currency,(select count(*) from orders where customer_id=c.id) order_count,(select count(*) from payments p join orders o on o.id=p.order_id where o.customer_id=c.id) payment_count,null::text blocked,c.deleted_by_name from customers c where c.deleted_at is not null
  union all
  select o.id,'order','#AS-'||o.number||' · '||o.product,o.deleted_at,o.deleted_by,o.total,o.currency,0,(select count(*) from payments where order_id=o.id),case when c.deleted_at is not null then 'استعيدي العميل أولاً' end,o.deleted_by_name from orders o join customers c on c.id=o.customer_id where o.deleted_at is not null
  union all
  select p.id,'payment','دفعة للطلب #AS-'||o.number,p.deleted_at,p.deleted_by,p.amount,o.currency,0,0,case when o.deleted_at is not null or c.deleted_at is not null then 'استعيدي العميل والطلب أولاً' end,p.deleted_by_name from payments p join orders o on o.id=p.order_id join customers c on c.id=o.customer_id where p.deleted_at is not null and can_pay
  union all
  select e.id,'expense',e.title,e.deleted_at,e.deleted_by,e.amount,e.currency,0,0,null,e.deleted_by_name from expenses e where e.deleted_at is not null and work_admin
  union all
  select a.id,'activity',left(a.text,200),a.deleted_at,a.deleted_by,null,null,0,0,null,a.deleted_by_name from activities a where a.deleted_at is not null and admin
 ) t left join profiles p on p.id=t.deleted_by;
 return result;
end $$;
revoke all on function public.load_recycle_bin() from public,anon;
grant execute on function public.load_recycle_bin() to authenticated;

create or replace function public.load_app() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb; can_profit boolean; result jsonb;
begin
 me:=my_profile();can_profit:=me->>'role'='admin' or coalesce((me->'permissions'->>'workAdmin')::boolean,false) or coalesce((me->'permissions'->>'profit')::boolean,false);
 select jsonb_build_object(
  'trash',load_recycle_bin(),
  'customers',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'city',c.city,'tag',c.tag) order by c.created_at desc) from customers c where c.deleted_at is null),'[]'::jsonb),
  'departments',coalesce((select jsonb_agg(to_jsonb(d) order by d.name) from departments d),'[]'::jsonb),
  'orders',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'customerId',o.customer_id,'departmentId',o.department_id,'items',o.items,'pricingMode',o.pricing_mode,'product',o.product,'details',o.details,'batch',o.batch,'quantity',o.quantity,'total',o.total,'cost',case when can_profit then o.cost else null end,'currency',o.currency,'status',o.status,'paymentMethod',o.payment_method,'image',o.image,'createdAt',o.created_at,'createdBy',coalesce(o.original_actor_name,p.name)) order by o.created_at desc) from orders o join profiles p on p.id=o.created_by join customers c on c.id=o.customer_id where o.deleted_at is null and c.deleted_at is null),'[]'::jsonb),
  'payments',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'orderId',x.order_id,'amount',x.amount,'receipt',x.receipt,'createdAt',x.created_at,'createdBy',coalesce(x.original_actor_name,p.name)) order by x.created_at desc) from payments x join profiles p on p.id=x.created_by join orders o on o.id=x.order_id join customers c on c.id=o.customer_id where x.deleted_at is null and o.deleted_at is null and c.deleted_at is null),'[]'::jsonb),
  'expenses',case when can_profit then coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'amount',e.amount,'currency',e.currency,'createdAt',e.created_at,'createdBy',coalesce(e.original_actor_name,p.name)) order by e.created_at desc) from expenses e join profiles p on p.id=e.created_by where e.deleted_at is null),'[]'::jsonb) else '[]'::jsonb end,
  'activities',coalesce((select jsonb_agg(a.item order by a.created_at desc) from (select jsonb_build_object('id',x.id,'text',x.text,'user',coalesce(x.original_actor_name,p.name),'protected',x.is_recycle_audit,'kind',x.kind,'createdAt',x.created_at) item,x.created_at from activities x join profiles p on p.id=x.actor where x.deleted_at is null order by x.created_at desc limit 1000) a),'[]'::jsonb),
  'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'username',p.username,'role',p.role,'permissions',p.permissions,'active',p.active) order by p.created_at) from profiles p where p.deleted_at is null and (me->>'role'='admin' or p.id=auth.uid())),'[]'::jsonb)
 ) into result;
 return jsonb_build_object('data',result,'profile',me);
end $$;



create or replace function public.app_command(action text,payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare normalized jsonb; receipt_path text; me jsonb; admin boolean; business_admin boolean; can_add boolean; can_pay boolean; can_delete boolean;
 new_id uuid; target orders; value numeric; already_paid numeric; msg text; activity_kind text:='system'; image_path text; affected integer;
begin
 perform pg_advisory_xact_lock(731904822);
 me:=my_profile();admin:=me->>'role'='admin';business_admin:=admin or coalesce((me->'permissions'->>'workAdmin')::boolean,false);
 can_add:=business_admin or coalesce((me->'permissions'->>'add')::boolean,false);
 can_pay:=business_admin or coalesce((me->'permissions'->>'payment')::boolean,false);
 can_delete:=business_admin or coalesce((me->'permissions'->>'delete')::boolean,false);
 if action in ('order','editOrder','customer','status','batch') and not can_add then raise exception 'لا توجد صلاحية لإضافة أو تعديل الطلبات'; end if;
 if action='payment' and not can_pay then raise exception 'لا توجد صلاحية لتسجيل دفعة';end if;
 if action in ('deleteOrder','deleteImage') and not can_delete then raise exception 'لا توجد صلاحية للحذف';end if;
 if action='staff' and not admin then raise exception 'إدارة الموظفين لإدارة النظام فقط';end if;
 if action in ('expense','department','deleteDepartment') and not business_admin then raise exception 'هذه العملية تتطلب صلاحيات العمل الكاملة';end if;
 if action in ('trash','restore','purge') then return recycle_record(action,payload->>'kind',(payload->>'id')::uuid,coalesce(payload->>'confirmation',''));end if;
 if action='deleteOrder' then return recycle_record('trash','order',(payload->>'id')::uuid,'');end if;
 if action='order' then
  if not exists(select 1 from customers where id=(payload->>'customerId')::uuid and deleted_at is null) then raise exception 'العميل غير متاح؛ استعيديه من السلة أولاً';end if;
 end if;
 if action='customer' and exists(select 1 from customers where id=(payload->>'id')::uuid and deleted_at is not null) then raise exception 'استعيدي العميل من السلة قبل تعديله';end if;
 if action in ('editOrder','payment','status','deleteImage') then
  if not exists(select 1 from orders o join customers c on c.id=o.customer_id where o.id=(case when action='payment' then payload->>'orderId' else payload->>'id' end)::uuid and o.deleted_at is null and c.deleted_at is null) then raise exception 'الطلب غير متاح؛ استعيديه من السلة أولاً';end if;
 end if;
 -- Storage paths are owned by the actor and may not point at arbitrary URLs / other staff uploads.
 if action in ('order','payment') then
  image_path:=nullif(case when action='order' then payload->>'image' else payload->>'receipt' end,'');
  if image_path is not null and (image_path !~ ('^' || auth.uid()::text || '/[0-9a-f-]+\.jpg$') or not exists(select 1 from media_archive where path=image_path and status='sent' and file_id is not null and purpose='attachment')) then raise exception 'مرجع صورة غير صالح';end if;
 end if;
 if action in ('order','editOrder') then
  if payload ? 'items' then
   normalized:=normalize_order_items(payload->'items',coalesce(payload->>'pricingMode','manual'));
   payload:=payload || jsonb_build_object('items',normalized->'items','product',normalized->>'product','quantity',normalized->'quantity','pricingMode',coalesce(payload->>'pricingMode','manual'));
   if payload->>'pricingMode'='per_item' and (payload->>'total')::numeric is distinct from (normalized->>'total')::numeric then raise exception 'إجمالي الطلب لا يطابق أسعار المنتجات وكمياتها';end if;
  elsif action='editOrder' then
   select * into target from orders where id=(payload->>'id')::uuid for update;
   if target.items is not null then raise exception 'حدّثي الصفحة لتعديل منتجات هذا الطلب دون فقد تفاصيلها';end if;
  end if;
 end if;
 case action
 when 'order' then
  value:=round(coalesce((payload->>'initialPaid')::numeric,0),2);
  if value<0 or value>(payload->>'total')::numeric or value='NaN'::numeric then raise exception 'راجع المبلغ المدفوع';end if;
  if value>0 and not can_pay then raise exception 'ليس لديك صلاحية لتسجيل دفعة أولى';end if;
  if payload->>'paymentMethod'='full' and value<>(payload->>'total')::numeric then raise exception 'الدفع الكامل يتطلب تحصيل الإجمالي';end if;
  if payload->>'paymentMethod'='delivery' and value<>0 then raise exception 'الدفع عند الاستلام لا يتضمن دفعة أولى';end if;
  receipt_path:=nullif(payload->>'initialReceipt','');
  if receipt_path is not null then
   if value<=0 then raise exception 'لا يمكن إرفاق سند بدون دفعة';end if;
   if receipt_path !~ ('^' || auth.uid()::text || '/[0-9a-f-]+\.jpg$') or not exists(select 1 from media_archive where path=receipt_path and status='sent' and file_id is not null and purpose='attachment') then raise exception 'مرجع سند غير صالح';end if;
  end if;
  insert into orders(id,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,image,created_by,items,pricing_mode)
  values(coalesce(nullif(payload->>'id','')::uuid,gen_random_uuid()),(payload->>'customerId')::uuid,(payload->>'departmentId')::uuid,trim(payload->>'product'),coalesce(payload->>'details',''),coalesce(payload->>'batch',''),(payload->>'quantity')::integer,(payload->>'total')::numeric,case when business_admin then (payload->>'cost')::numeric else null end,payload->>'currency',payload->>'status',payload->>'paymentMethod',image_path,auth.uid(),payload->'items',coalesce(payload->>'pricingMode','manual')) returning * into target;
  if value>0 then insert into payments(order_id,amount,receipt,created_by) values(target.id,value,receipt_path,auth.uid());end if;
  msg:='أضافت طلباً جديداً #AS-'||target.number;activity_kind:='order';new_id:=target.id;
 when 'editOrder' then
  select * into target from orders where id=(payload->>'id')::uuid for update;
  if not found then raise exception 'الطلب غير موجود';end if;
  select coalesce(sum(amount),0) into already_paid from payments where order_id=target.id and deleted_at is null;
  if (payload->>'total')::numeric<already_paid then raise exception 'الإجمالي أقل من المبلغ المدفوع';end if;
  if exists(select 1 from payments where order_id=target.id) and payload->>'currency'<>target.currency then raise exception 'لا يمكن تغيير العملة بعد تسجيل دفعة';end if;
  update orders set items=case when payload ? 'items' then payload->'items' else items end,pricing_mode=coalesce(payload->>'pricingMode',pricing_mode),product=trim(payload->>'product'),details=coalesce(payload->>'details',''),batch=coalesce(payload->>'batch',''),quantity=(payload->>'quantity')::integer,total=(payload->>'total')::numeric,currency=payload->>'currency',cost=case when business_admin then (payload->>'cost')::numeric else cost end where id=target.id;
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
  select coalesce(sum(amount),0) into already_paid from payments where order_id=target.id and deleted_at is null;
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
  update orders set status=payload->>'status' where batch=payload->>'batch' and department_id=(payload->>'departmentId')::uuid and deleted_at is null and exists(select 1 from customers c where c.id=orders.customer_id and c.deleted_at is null);
  get diagnostics affected=row_count;
  if affected=0 then raise exception 'الدفعة غير موجودة';end if;
  msg:='حدّثت الدفعة '||(payload->>'batch')||' ('||affected||' طلبات)';
 when 'deleteImage' then
  select * into target from orders where id=(payload->>'id')::uuid for update;
  if not found then raise exception 'الطلب غير موجود';end if;
  select coalesce(sum(amount),0) into already_paid from payments where order_id=target.id and deleted_at is null;
  if already_paid<target.total then raise exception 'حذف الصور متاح بعد اكتمال السداد فقط';end if;
  if exists(select 1 from media_archive where status='pending' and (path=target.image or path in(select receipt from payments where order_id=target.id and deleted_at is null))) then raise exception 'انتظري اكتمال أرشفة الصور على تليجرام قبل حذفها';end if;
  insert into media_gc(path) select target.image where target.image is not null union select receipt from payments where order_id=target.id and deleted_at is null and receipt is not null on conflict do nothing;
  update orders set image=null where id=target.id;
  update payments set receipt=null where order_id=target.id and deleted_at is null;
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




create or replace function public.restore_business_snapshot(snapshot jsonb, actor_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare item jsonb; actor_name text; collection text;
begin
 if not exists(select 1 from profiles where id=actor_id and role='admin' and active) then raise exception 'الأدمن فقط يمكنه الاسترجاع';end if;
 if snapshot->>'format' is distinct from 'ASOOM-PORTABLE' or snapshot->>'version' is distinct from '2' then raise exception 'صيغة نسخة غير مدعومة';end if;
 foreach collection in array array['customers','departments','orders','payments','expenses','activities','profiles','media'] loop
  if jsonb_typeof(snapshot->collection) is distinct from 'array' then raise exception 'نسخة غير مكتملة';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(snapshot->'media') m where m->>'status' is distinct from 'sent') then raise exception 'يوجد مرفق غير مؤكد في النسخة';end if;
 lock table customers,departments,orders,payments,expenses,activities,media_archive in access exclusive mode;
 if exists(select 1 from customers) or exists(select 1 from orders) or exists(select 1 from payments)
 or exists(select 1 from expenses) or exists(select 1 from activities) or exists(select 1 from media_archive)
 then raise exception 'الاسترجاع مسموح إلى قاعدة فارغة فقط؛ لن نستبدل بيانات موجودة';end if;
 delete from departments;
 insert into customers(id,name,phone,city,tag,created_at,deleted_at,deleted_by,deleted_by_name) select id,name,phone,city,tag,created_at,deleted_at,case when deleted_at is not null then actor_id else null end,case when deleted_at is not null then coalesce(deleted_by_name,'من النسخة المستعادة') else null end from jsonb_populate_recordset(null::customers,snapshot->'customers');
 insert into departments select * from jsonb_populate_recordset(null::departments,snapshot->'departments');
 for item in select * from jsonb_array_elements(snapshot->'orders') loop
  select p->>'name' into actor_name from jsonb_array_elements(snapshot->'profiles') p where p->>'id'=item->>'created_by';
  insert into orders(id,number,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,image,created_at,created_by,original_actor_name,items,pricing_mode,deleted_at,deleted_by,deleted_by_name) overriding system value
  select id,number,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,image,created_at,actor_id,coalesce(original_actor_name,actor_name,'من النسخة المستعادة'),items,coalesce(pricing_mode,'manual'),deleted_at,case when deleted_at is not null then actor_id else null end,case when deleted_at is not null then coalesce(deleted_by_name,'من النسخة المستعادة') else null end from jsonb_populate_record(null::orders,item);
 end loop;
 for item in select * from jsonb_array_elements(snapshot->'payments') loop
  select p->>'name' into actor_name from jsonb_array_elements(snapshot->'profiles') p where p->>'id'=item->>'created_by';
  insert into payments(id,order_id,amount,receipt,created_at,created_by,original_actor_name,deleted_at,deleted_by,deleted_by_name)
  select id,order_id,amount,receipt,created_at,actor_id,coalesce(original_actor_name,actor_name,'من النسخة المستعادة'),deleted_at,case when deleted_at is not null then actor_id else null end,case when deleted_at is not null then coalesce(deleted_by_name,'من النسخة المستعادة') else null end from jsonb_populate_record(null::payments,item);
 end loop;
 for item in select * from jsonb_array_elements(snapshot->'expenses') loop
  select p->>'name' into actor_name from jsonb_array_elements(snapshot->'profiles') p where p->>'id'=item->>'created_by';
  insert into expenses(id,title,amount,currency,created_at,created_by,original_actor_name,deleted_at,deleted_by,deleted_by_name)
  select id,title,amount,currency,created_at,actor_id,coalesce(original_actor_name,actor_name,'من النسخة المستعادة'),deleted_at,case when deleted_at is not null then actor_id else null end,case when deleted_at is not null then coalesce(deleted_by_name,'من النسخة المستعادة') else null end from jsonb_populate_record(null::expenses,item);
 end loop;
 for item in select * from jsonb_array_elements(snapshot->'activities') loop
  select p->>'name' into actor_name from jsonb_array_elements(snapshot->'profiles') p where p->>'id'=item->>'actor';
  insert into activities(id,text,actor,kind,created_at,original_actor_name,deleted_at,deleted_by,deleted_by_name,is_recycle_audit)
  select id,text,actor_id,kind,created_at,coalesce(original_actor_name,actor_name,'من النسخة المستعادة'),deleted_at,case when deleted_at is not null then actor_id else null end,case when deleted_at is not null then coalesce(deleted_by_name,'من النسخة المستعادة') else null end,coalesce(is_recycle_audit,false) from jsonb_populate_record(null::activities,item);
 end loop;
 insert into media_archive(id,path,caption,status,attempts,created_at,file_id,file_unique_id,message_id,chat_id,bot_id,mime_type,purpose,order_id,storage_purged)
 select id,path,caption,'sent',attempts,created_at,file_id,file_unique_id,message_id,chat_id,bot_id,mime_type,purpose,order_id,true from jsonb_populate_recordset(null::media_archive,snapshot->'media');
 if exists(select 1 from media_archive where file_id is null or (length(file_id) not between 5 and 512 or file_id !~ '^[A-Za-z0-9_-]+$') or bot_id is null)
 or exists(select 1 from orders o where image is not null and not exists(select 1 from media_archive m where m.path=o.image))
 or exists(select 1 from payments p where receipt is not null and not exists(select 1 from media_archive m where m.path=p.receipt))
 then raise exception 'مراجع المرفقات غير مكتملة';end if;
 if exists(select 1 from orders o join payments p on p.order_id=o.id where p.deleted_at is null group by o.id,o.total having sum(p.amount)>o.total)
 then raise exception 'دفعات النسخة تتجاوز قيمة الطلب';end if;
 insert into activities(text,actor,kind) values('استعادت بيانات العمل من نسخة مشفرة إلى قاعدة فارغة',actor_id,'system');
 perform setval(pg_get_serial_sequence('orders','number'),greatest(coalesce((select max(number) from orders),1000),1000),true);
 return jsonb_build_object('ok',true,'orders',(select count(*) from orders),'customers',(select count(*) from customers));
end $$;


create function public.recycle_bin_ready() returns boolean language sql stable set search_path=public,pg_temp as $$select true$$;
revoke all on function public.recycle_bin_ready() from public,anon;
grant execute on function public.recycle_bin_ready() to authenticated;
create function public.media_record_available(media_path text, viewer uuid) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from profiles where id=viewer and active and deleted_at is null) and (
  exists(select 1 from orders o join customers c on c.id=o.customer_id where o.image=media_path and o.deleted_at is null and c.deleted_at is null)
  or exists(select 1 from payments p join orders o on o.id=p.order_id join customers c on c.id=o.customer_id where p.receipt=media_path and p.deleted_at is null and o.deleted_at is null and c.deleted_at is null)
 );
$$;
revoke all on function public.media_record_available(text,uuid) from public,anon,authenticated;
grant execute on function public.media_record_available(text,uuid) to service_role;
commit;
