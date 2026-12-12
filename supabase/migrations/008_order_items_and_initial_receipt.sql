begin;
-- Optional line items: old orders remain untouched with items=NULL and manual pricing.
alter table public.orders add column items jsonb;
alter table public.orders add column pricing_mode text not null default 'manual' check(pricing_mode in ('manual','per_item'));
create function public.normalize_order_items(rows jsonb, mode text) returns jsonb language plpgsql immutable set search_path=public,pg_temp as $$
declare item jsonb; result jsonb:='[]'::jsonb; n numeric; price numeric; qty integer:=0; amount numeric:=0; title text; detail text; first_name text;
begin
 if mode is null or mode not in ('manual','per_item') or jsonb_typeof(rows) is distinct from 'array' then raise exception 'منتجات أو طريقة تسعير غير صالحة';end if;
 if jsonb_array_length(rows) not between 1 and 50 then raise exception 'أضيفي من منتج واحد إلى 50 منتجاً';end if;
 for item in select * from jsonb_array_elements(rows) loop
  if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item->'name') is distinct from 'string' or jsonb_typeof(item->'quantity') is distinct from 'number' then raise exception 'بيانات منتج غير صالحة';end if;
  title:=trim(item->>'name'); detail:=coalesce(item->>'details','');
  if item ? 'details' and jsonb_typeof(item->'details') not in ('string','null') then raise exception 'تفاصيل المنتج نص اختياري';end if;
  if length(title) not between 1 and 160 or length(detail)>3000 then raise exception 'راجعي اسم وتفاصيل المنتج';end if;
  n:=(item->>'quantity')::numeric;
  if n<>trunc(n) or n not between 1 and 10000 then raise exception 'كمية المنتج يجب أن تكون عدداً صحيحاً موجباً';end if;
  qty:=qty+n::integer;price:=null;
  if mode='per_item' then
   if jsonb_typeof(item->'unitPrice') is distinct from 'number' then raise exception 'أدخلي سعر الوحدة لكل منتج';end if;
   price:=(item->>'unitPrice')::numeric;
   if price<0 or price>=100000000000 or price<>round(price,2) then raise exception 'سعر المنتج غير صالح أو يتجاوز منزلتين عشريتين';end if;
   amount:=amount+price*n;
  end if;
  if first_name is null then first_name:=title;end if;
  result:=result||jsonb_build_array(jsonb_build_object('name',title,'details',trim(detail),'quantity',n,'unitPrice',price));
 end loop;
 if qty>10000 or amount>=100000000000 then raise exception 'إجمالي الكمية أو المبلغ يتجاوز حد الطلب';end if;
 return jsonb_build_object('items',result,'quantity',qty,'total',case when mode='per_item' then amount else null end,'product',left(first_name||case when jsonb_array_length(rows)>1 then ' + '||(jsonb_array_length(rows)-1)::text||' منتجات' else '' end,160));
end $$;
create function public.order_items_consistent(rows jsonb, mode text, qty integer, amount numeric) returns boolean language plpgsql immutable set search_path=public,pg_temp as $$
declare parsed jsonb;
begin
 if rows is null then return mode='manual';end if;
 parsed:=normalize_order_items(rows,mode);
 return (parsed->>'quantity')::integer=qty and (mode='manual' or (parsed->>'total')::numeric=amount);
end $$;
revoke all on function public.normalize_order_items(jsonb,text),public.order_items_consistent(jsonb,text,integer,numeric) from public,anon,authenticated;
grant execute on function public.normalize_order_items(jsonb,text),public.order_items_consistent(jsonb,text,integer,numeric) to service_role;
alter table public.orders add constraint order_items_match_total check(public.order_items_consistent(items,pricing_mode,quantity,total));

create or replace function public.load_app() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb; can_profit boolean; result jsonb;
begin
 me:=my_profile();can_profit:=me->>'role'='admin' or coalesce((me->'permissions'->>'workAdmin')::boolean,false) or coalesce((me->'permissions'->>'profit')::boolean,false);
 select jsonb_build_object(
  'customers',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'city',c.city,'tag',c.tag) order by c.created_at desc) from customers c),'[]'::jsonb),
  'departments',coalesce((select jsonb_agg(to_jsonb(d) order by d.name) from departments d),'[]'::jsonb),
  'orders',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'customerId',o.customer_id,'departmentId',o.department_id,'items',o.items,'pricingMode',o.pricing_mode,'product',o.product,'details',o.details,'batch',o.batch,'quantity',o.quantity,'total',o.total,'cost',case when can_profit then o.cost else null end,'currency',o.currency,'status',o.status,'paymentMethod',o.payment_method,'image',o.image,'createdAt',o.created_at,'createdBy',coalesce(o.original_actor_name,p.name)) order by o.created_at desc) from orders o join profiles p on p.id=o.created_by),'[]'::jsonb),
  'payments',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'orderId',x.order_id,'amount',x.amount,'receipt',x.receipt,'createdAt',x.created_at,'createdBy',coalesce(x.original_actor_name,p.name)) order by x.created_at desc) from payments x join profiles p on p.id=x.created_by),'[]'::jsonb),
  'expenses',case when can_profit then coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'amount',e.amount,'currency',e.currency,'createdAt',e.created_at,'createdBy',coalesce(e.original_actor_name,p.name)) order by e.created_at desc) from expenses e join profiles p on p.id=e.created_by),'[]'::jsonb) else '[]'::jsonb end,
  'activities',coalesce((select jsonb_agg(a.item order by a.created_at desc) from (select jsonb_build_object('id',x.id,'text',x.text,'user',coalesce(x.original_actor_name,p.name),'kind',x.kind,'createdAt',x.created_at) item,x.created_at from activities x join profiles p on p.id=x.actor order by x.created_at desc limit 1000) a),'[]'::jsonb),
  'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'username',p.username,'role',p.role,'permissions',p.permissions,'active',p.active) order by p.created_at) from profiles p where p.deleted_at is null and (me->>'role'='admin' or p.id=auth.uid())),'[]'::jsonb)
 ) into result;
 return jsonb_build_object('data',result,'profile',me);
end $$;


create or replace function public.app_command(action text,payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare normalized jsonb; receipt_path text; me jsonb; admin boolean; business_admin boolean; can_add boolean; can_pay boolean; can_delete boolean;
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
  select coalesce(sum(amount),0) into already_paid from payments where order_id=target.id;
  if (payload->>'total')::numeric<already_paid then raise exception 'الإجمالي أقل من المبلغ المدفوع';end if;
  if already_paid>0 and payload->>'currency'<>target.currency then raise exception 'لا يمكن تغيير العملة بعد تسجيل دفعة';end if;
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
 insert into customers(id,name,phone,city,tag,created_at) select id,name,phone,city,tag,created_at from jsonb_populate_recordset(null::customers,snapshot->'customers');
 insert into departments select * from jsonb_populate_recordset(null::departments,snapshot->'departments');
 for item in select * from jsonb_array_elements(snapshot->'orders') loop
  select p->>'name' into actor_name from jsonb_array_elements(snapshot->'profiles') p where p->>'id'=item->>'created_by';
  insert into orders(id,number,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,image,created_at,created_by,original_actor_name,items,pricing_mode) overriding system value
  select id,number,customer_id,department_id,product,details,batch,quantity,total,cost,currency,status,payment_method,image,created_at,actor_id,coalesce(original_actor_name,actor_name,'من النسخة المستعادة'),items,coalesce(pricing_mode,'manual') from jsonb_populate_record(null::orders,item);
 end loop;
 for item in select * from jsonb_array_elements(snapshot->'payments') loop
  select p->>'name' into actor_name from jsonb_array_elements(snapshot->'profiles') p where p->>'id'=item->>'created_by';
  insert into payments(id,order_id,amount,receipt,created_at,created_by,original_actor_name)
  select id,order_id,amount,receipt,created_at,actor_id,coalesce(original_actor_name,actor_name,'من النسخة المستعادة') from jsonb_populate_record(null::payments,item);
 end loop;
 for item in select * from jsonb_array_elements(snapshot->'expenses') loop
  select p->>'name' into actor_name from jsonb_array_elements(snapshot->'profiles') p where p->>'id'=item->>'created_by';
  insert into expenses(id,title,amount,currency,created_at,created_by,original_actor_name)
  select id,title,amount,currency,created_at,actor_id,coalesce(original_actor_name,actor_name,'من النسخة المستعادة') from jsonb_populate_record(null::expenses,item);
 end loop;
 for item in select * from jsonb_array_elements(snapshot->'activities') loop
  select p->>'name' into actor_name from jsonb_array_elements(snapshot->'profiles') p where p->>'id'=item->>'actor';
  insert into activities(id,text,actor,kind,created_at,original_actor_name)
  select id,text,actor_id,kind,created_at,coalesce(original_actor_name,actor_name,'من النسخة المستعادة') from jsonb_populate_record(null::activities,item);
 end loop;
 insert into media_archive(id,path,caption,status,attempts,created_at,file_id,file_unique_id,message_id,chat_id,bot_id,mime_type,purpose,order_id,storage_purged)
 select id,path,caption,'sent',attempts,created_at,file_id,file_unique_id,message_id,chat_id,bot_id,mime_type,purpose,order_id,true from jsonb_populate_recordset(null::media_archive,snapshot->'media');
 if exists(select 1 from media_archive where file_id is null or (length(file_id) not between 5 and 512 or file_id !~ '^[A-Za-z0-9_-]+$') or bot_id is null)
 or exists(select 1 from orders o where image is not null and not exists(select 1 from media_archive m where m.path=o.image))
 or exists(select 1 from payments p where receipt is not null and not exists(select 1 from media_archive m where m.path=p.receipt))
 then raise exception 'مراجع المرفقات غير مكتملة';end if;
 if exists(select 1 from orders o join payments p on p.order_id=o.id group by o.id,o.total having sum(p.amount)>o.total)
 then raise exception 'دفعات النسخة تتجاوز قيمة الطلب';end if;
 insert into activities(text,actor,kind) values('استعادت بيانات العمل من نسخة مشفرة إلى قاعدة فارغة',actor_id,'system');
 perform setval(pg_get_serial_sequence('orders','number'),greatest(coalesce((select max(number) from orders),1000),1000),true);
 return jsonb_build_object('ok',true,'orders',(select count(*) from orders),'customers',(select count(*) from customers));
end $$;

commit;
