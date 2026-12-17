-- Opt-in task accounts. Never restore legacy access implicitly on unassignment.
begin;
create table public.desk_access (
 actor uuid primary key references public.profiles(id),
 title text not null check(length(title) between 1 and 60),
 grants text[] not null,
 customers uuid[] not null default '{}',
 orders uuid[] not null default '{}',
 global_scope boolean not null default false,
 version integer not null default 1
);
create table public.desk_handoffs(
 order_id uuid primary key references public.orders(id) on delete cascade,
 step text not null,
 version integer not null,
 memo text not null default '',
 changed_at timestamptz not null default now()
);
create table public.desk_audit(
 id bigint generated always as identity primary key, actor uuid not null,
 subject uuid not null, event text not null, at timestamptz not null default now()
);
alter table public.desk_access enable row level security;
alter table public.desk_handoffs enable row level security;
alter table public.desk_audit enable row level security;
revoke all on public.desk_access,public.desk_handoffs,public.desk_audit from public,anon,authenticated;
grant select(actor) on public.desk_access to service_role;

-- All existing security-definer business commands must fail closed for task-only staff.
create or replace function public.my_profile() returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare p public.profiles;
begin
 select * into p from public.profiles where id=auth.uid() and active and deleted_at is null;
 if not found then raise exception 'الحساب غير فعال أو غير مصرح';end if;
 if p.role='staff' and exists(select from public.desk_access where actor=p.id) then
   raise exception using errcode='P0080',message='TASK_ACCOUNT';
 end if;
 return jsonb_build_object('id',p.id,'name',p.name,'username',p.username,'role',p.role,'permissions',p.permissions,'active',p.active);
end $$;

create function public.desk_session() returns jsonb language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select jsonb_build_object('id',p.id,'active',true,'role','staff','taskOnly',true,'name',p.name,'username',p.username,'permissions',jsonb_build_object('add',false,'profit',false,'delete',false,'payment',false))
 from public.profiles p join public.desk_access d on d.actor=p.id where p.id=auth.uid() and p.active and p.deleted_at is null and p.role='staff'
$$;

create function public.desk_command(op text, input jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
 uid uuid:=auth.uid();
 who public.profiles;
 a public.desk_access;
 dest uuid;
 stages text[]:=array['intake','pricing','invoice','collect','group','transfer','purchase','shipping','sort','delivery','settle','close','returns'];
 available text[]:=stages||array['view','customer','finance','cost','profit','advisor','report','balances','export','print','message','approve','advance','add','edit','delete'];
 task record;
 result jsonb:='[]';
 next_step text;
 note text;
begin
 if op is distinct from 'list' then perform pg_advisory_xact_lock(731904822);end if;
 select * into strict who from public.profiles where id=uid and active and deleted_at is null;
 if op in ('configure','settings') then
   if who.role<>'admin' then raise exception 'FORBIDDEN';end if;
   if op='configure' then
     dest:=(input->>'actor')::uuid;
     perform 1 from public.profiles where id=dest and role='staff' and deleted_at is null for update;
     if not found then raise exception 'FORBIDDEN';end if;
     select * into a from public.desk_access where actor=dest;
     if coalesce(a.version,0) is distinct from (input->>'version')::integer then raise exception 'STALE_ROLE';end if;
     if jsonb_typeof(input->'grants') is distinct from 'array' or jsonb_typeof(input->'all') is distinct from 'boolean' then raise exception 'INVALID_ROLE';end if;
     a.grants:=array(select jsonb_array_elements_text(input->'grants'));
     if not a.grants <@ available or cardinality(a.grants)>40 then raise exception 'INVALID_ROLE';end if;
     a.customers:=array(select jsonb_array_elements_text(input->'customers')::uuid);
     a.orders:=array(select jsonb_array_elements_text(input->'orders')::uuid);
     if (input->>'all')::boolean and cardinality(a.customers)+cardinality(a.orders)>0 then raise exception 'AMBIGUOUS_SCOPE';end if;
     insert into public.desk_access(actor,title,grants,customers,orders,global_scope,version)
     values(dest,btrim(input->>'title'),a.grants,a.customers,a.orders,(input->>'all')::boolean,coalesce(a.version,0)+1)
     on conflict(actor) do update set title=excluded.title,grants=excluded.grants,customers=excluded.customers,orders=excluded.orders,global_scope=excluded.global_scope,version=excluded.version;
     insert into public.desk_audit(actor,subject,event) values(uid,dest,'configure:'||coalesce(a.version+1,1));
   end if;
   return coalesce((select jsonb_agg(to_jsonb(d)) from public.desk_access d),'[]');
 end if;
 if who.role='admin' then a.grants:=available;a.global_scope:=true;a.title:='الإدارة';
 else select * into strict a from public.desk_access where actor=uid;end if;
 if not 'view'=any(a.grants) then return jsonb_build_object('title',a.title,'grants','[]'::jsonb,'tasks','[]'::jsonb);end if;
 if op is null or op not in ('list','advance','add','edit','delete','message','print','export','returns') then raise exception 'INVALID_OPERATION';end if;
 if op<>'list' and not op=any(a.grants) then raise exception 'FORBIDDEN';end if;
 if op<>'list' then dest:=(input->>'id')::uuid;if dest is null then raise exception 'INVALID_ORDER';end if;end if;
 for task in
   select o.*,c.name as customer,coalesce(h.version,0) as revision,coalesce(h.memo,'') as memo,
    coalesce(h.changed_at,o.created_at) as since,
    case when o.status='cancelled' then 'cancelled'
         when h.step='returns' then 'returns'
         when h.step='closed' then 'closed'
         when o.status='completed' and (h.step is null or h.step not in ('settle','close')) then 'settle'
         when o.status='shipping' and (h.step is null or h.step not in ('shipping','sort','delivery','settle','close')) then 'shipping'
         when inv.order_id is not null and o.status='pending' and coalesce(h.step,'intake') in ('intake','pricing','invoice','collect','group','transfer','purchase') then
           case when totals.received<>totals.net then 'collect'
                when h.step in ('transfer','purchase') then h.step else 'group' end
         else coalesce(h.step,'intake') end as stage,
    totals.received as paid, totals.net as net_total
   from public.orders o join public.customers c on c.id=o.customer_id
   left join asoom_operations.invoice_projection inv on inv.order_id=o.id
   cross join lateral (select coalesce(inv.net_minor / case when o.currency='YER' then 1 else 100 end,o.total) net,
      coalesce((select sum(p.amount) from public.payments p where p.order_id=o.id and p.deleted_at is null),0) received) totals
   left join public.desk_handoffs h on h.order_id=o.id
   where o.deleted_at is null and c.deleted_at is null and (dest is null or o.id=dest)
   and (a.global_scope or ((cardinality(a.orders)>0 or cardinality(a.customers)>0)
   and (cardinality(a.orders)=0 or o.id=any(a.orders)) and (cardinality(a.customers)=0 or c.id=any(a.customers))))
   order by since,o.id
 loop
   if task.stage='cancelled' or not (task.stage=any(a.grants) or (task.stage='closed' and 'returns'=any(a.grants))) then continue;end if;
   if op='list' then
     result:=result||jsonb_build_array(jsonb_build_object('id',task.id,'number',task.number,'label',task.product,'quantity',task.quantity,
       'customer',case when 'customer'=any(a.grants) then task.customer end,'currency',task.currency,
       'amount',case when 'finance'=any(a.grants) then task.net_total end,'due',case when 'finance'=any(a.grants) then task.net_total-task.paid end,
       'cost',case when 'cost'=any(a.grants) then task.cost end,'profit',case when 'profit'=any(a.grants) and 'cost'=any(a.grants) and 'finance'=any(a.grants) then task.net_total-task.cost end,
       'stage',task.stage,'version',task.revision,'since',task.since,'memo',task.memo));
   else
     if task.revision is distinct from (input->>'version')::integer or task.stage is distinct from input->>'stage' then raise exception 'STALE_TASK';end if;
     next_step:=task.stage;note:=task.memo;
     if op='advance' then
       if task.stage='closed' or (task.stage in ('purchase','invoice','settle','returns','close') and not 'approve'=any(a.grants)) then raise exception 'FORBIDDEN';end if;
       if task.stage in ('collect','group','transfer','purchase','settle','close') and task.paid<>task.net_total then raise exception 'RECONCILE_FIRST';end if;
       if task.stage in ('delivery','settle','close') and task.status<>'completed' then raise exception 'DELIVERY_REQUIRED';end if;
       next_step:=case when task.stage='returns' then 'settle' when task.stage='close' then 'closed' else stages[array_position(stages,task.stage)+1] end;
     elsif op='returns' then
       if task.stage not in ('closed','settle','close','delivery') then raise exception 'INVALID_RETURN';end if;
       next_step:='returns';
     elsif op in ('add','edit','delete') then
       if (op='add')<>(task.memo='') then raise exception 'STALE_NOTE';end if;
       note:=case when op='delete' then '' else btrim(input->>'memo') end;
       if note is null or length(note)>250 or (op<>'delete' and note='') then raise exception 'INVALID_NOTE';end if;
     end if;
     if op not in ('message','print','export') then
       insert into public.desk_handoffs(order_id,step,version,memo) values(dest,next_step,task.revision+1,note)
       on conflict(order_id) do update set step=excluded.step,version=excluded.version,memo=excluded.memo,changed_at=now();
     end if;
     insert into public.desk_audit(actor,subject,event) values(uid,dest,op||':'||task.stage||':'||next_step);
     return jsonb_build_object('ok',true);
   end if;
 end loop;
 if op<>'list' then raise exception 'FORBIDDEN';end if;
 return jsonb_build_object('title',a.title,'grants',a.grants,'tasks',result);
end $$;
revoke all on function public.desk_command(text,jsonb),public.desk_session() from public,anon;
grant execute on function public.desk_command(text,jsonb),public.desk_session() to authenticated;
commit;
