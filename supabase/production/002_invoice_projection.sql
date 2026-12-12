-- Additive net-invoice contract. Does NOT relax total>0 or order_items_match_total.
-- Original order.total/items remain the gross sale offer; approved invoice is authoritative net.
begin;
set local lock_timeout='5s';
set local statement_timeout='20s';
select pg_advisory_xact_lock(731904822);
create table asoom_operations.invoice_projection (
 order_id uuid primary key references public.orders(id),
 currency text not null check(currency in ('YER','SAR','USD')),
 gross_minor numeric(16,0) not null check(gross_minor>0),
 net_minor numeric(16,0) not null check(net_minor>=0),
 discount_minor numeric(16,0) not null check(discount_minor>=0),
 approved_by uuid not null references public.profiles(id),
 reason text not null check(length(trim(reason)) between 1 and 1000),
 snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),
 created_at timestamptz not null default now(),
 check(net_minor+discount_minor=gross_minor)
);
alter table asoom_operations.invoice_projection enable row level security;
revoke all on asoom_operations.invoice_projection from public,anon,authenticated;
grant select,insert on asoom_operations.invoice_projection to service_role;
create trigger invoice_projection_locked before update or delete on asoom_operations.invoice_projection for each row execute function asoom_operations.audit_locked();

create function asoom_operations.invoice_total(target uuid) returns numeric language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(p.net_minor / case when o.currency='YER' then 1 else 100 end,o.total)
 from public.orders o left join asoom_operations.invoice_projection p on p.order_id=o.id where o.id=target
$$;
revoke all on function asoom_operations.invoice_total(uuid) from public,anon,authenticated;

create function asoom_operations.check_invoice_projection() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare o public.orders; a public.profiles; paid numeric; scale numeric;
begin
 perform pg_advisory_xact_lock(731904822);
 select * into strict o from public.orders where id=new.order_id for update;
 select * into strict a from public.profiles where id=new.approved_by;
 scale:=case when o.currency='YER' then 1 else 100 end;
 select coalesce(sum(amount),0) into paid from public.payments where order_id=o.id and deleted_at is null;
 if not a.active or a.deleted_at is not null or a.role<>'admin' or o.deleted_at is not null
    or new.currency<>o.currency or new.gross_minor<>o.total*scale or paid*scale>new.net_minor
    or new.snapshot->>'approvedBy' is distinct from new.approved_by::text
    or new.snapshot->>'reason' is distinct from new.reason
    or new.snapshot->'order'->>'id' is distinct from o.id::text
    or new.snapshot->'order'->>'currency' is distinct from o.currency
    or (new.snapshot->'order'->>'total')::numeric is distinct from new.net_minor/scale
    or new.snapshot->'price'->'netTotal'->>'minor' is distinct from new.net_minor::text
 then raise exception 'INVOICE_PROJECTION_INVALID_OR_PAID_EXCEEDS_NET';end if;
 return new;
end $$;
create trigger invoice_projection_checked before insert on asoom_operations.invoice_projection for each row execute function asoom_operations.check_invoice_projection();

-- Applies equally to original app_command, restore from recycle bin, and the engine bridge.
create function asoom_operations.check_net_payment() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
declare effective numeric; paid numeric;
begin
 perform pg_advisory_xact_lock(731904822);
 perform 1 from public.orders where id=new.order_id for update;
 effective:=asoom_operations.invoice_total(new.order_id);
 select coalesce(sum(amount),0) into paid from public.payments where order_id=new.order_id and deleted_at is null and id<>new.id;
 if new.deleted_at is null and paid+new.amount>effective then raise exception 'PAYMENT_EXCEEDS_INVOICE_NET';end if;
 return new;
end $$;
create trigger approved_invoice_payment_guard before insert or update on public.payments for each row execute function asoom_operations.check_net_payment();

create function asoom_operations.lock_invoice_order() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform pg_advisory_xact_lock(731904822);
 if exists(select 1 from asoom_operations.invoice_projection where order_id=old.id) and
 (new.customer_id,new.department_id,new.product,new.details,new.quantity,new.total,new.currency,new.items,new.pricing_mode)
 is distinct from (old.customer_id,old.department_id,old.product,old.details,old.quantity,old.total,old.currency,old.items,old.pricing_mode)
 then raise exception 'APPROVED_INVOICE_COMMERCIAL_FIELDS_LOCKED';end if;
 return new;
end $$;
create trigger approved_invoice_order_guard before update on public.orders for each row execute function asoom_operations.lock_invoice_order();

-- Keep original authorization, joins, trash filtering and privacy of load_app unchanged.
-- Require the reviewed exact original projection before replacing only the total expression.
do $$declare source text;begin
 source:=pg_get_functiondef('public.load_app()'::regprocedure);
 if length(source)-length(replace(source,'''total'',o.total',''))<>length('''total'',o.total') then raise exception 'UNREVIEWED_LOAD_APP_DEFINITION';end if;
 source:=replace(source,'''total'',o.total','''total'',asoom_operations.invoice_total(o.id)');
 if position('return jsonb_build_object(''data'',result,''profile'',me);' in source)=0 then raise exception 'UNREVIEWED_LOAD_APP_RETURN';end if;
 source:=replace(source,'return jsonb_build_object(''data'',result,''profile'',me);',
 $projection$return jsonb_build_object('data',result || jsonb_build_object('invoices',coalesce((select jsonb_object_agg(i.order_id::text,(i.snapshot #- '{order,cost}') - 'approvedBy' - 'reason') from asoom_operations.invoice_projection i join public.orders o on o.id=i.order_id join public.customers c on c.id=o.customer_id where o.deleted_at is null and c.deleted_at is null),'{}'::jsonb)),'profile',me);$projection$);
 execute source;
end $$;
revoke all on function asoom_operations.check_invoice_projection(),asoom_operations.check_net_payment(),asoom_operations.lock_invoice_order() from public,anon,authenticated;
commit;
