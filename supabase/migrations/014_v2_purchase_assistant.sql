begin;
-- P08: internal purchase lists, progress snapshots and recorded supplier orders.
-- Implements B12 (cart != purchase) and B13 (internal list first).
-- Additive only. No supplier network, cookies or payment data is stored here.

create table public.v2_purchase_lists (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  group_id uuid references public.v2_purchase_groups(id),
  revision integer not null default 1 check(revision >= 1),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.v2_purchase_list_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.v2_purchase_lists(id) on delete cascade,
  item_key text not null check(length(trim(item_key)) between 1 and 200),
  sku text not null check(length(trim(sku)) between 1 and 200),
  title text not null check(length(trim(title)) between 1 and 300),
  quantity integer not null check(quantity between 1 and 10000),
  unit_price_minor text check(unit_price_minor is null or unit_price_minor ~ '^[0-9]+$'),
  currency text not null check(currency in ('YER','SAR','USD')),
  note text,
  unique(list_id, item_key)
);

-- Progress snapshot for resume after the browser closes.
create table public.v2_purchase_progress (
  list_id uuid primary key references public.v2_purchase_lists(id) on delete cascade,
  state text not null default 'not-started'
    check(state in ('not-started','cart-populated','checkout-unknown','order-confirmed','abandoned')),
  last_confirmed_step text not null check(length(trim(last_confirmed_step)) between 1 and 200),
  saved_at timestamptz not null default now()
);

-- Supplier orders are recorded ONLY from a confirmed state.
create table public.v2_supplier_orders (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.v2_purchase_lists(id),
  supplier_order_ref text not null check(length(trim(supplier_order_ref)) between 1 and 200),
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null references public.profiles(id),
  unique(list_id, supplier_order_ref)
);

-- Guard: a supplier order cannot be recorded unless progress is order-confirmed.
create function public.v2_supplier_order_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare st text;
begin
  select state into st from public.v2_purchase_progress where list_id = new.list_id;
  if st is distinct from 'order-confirmed' then
    raise exception 'لا يمكن تسجيل طلب مزود قبل تأكيد الشراء (الإضافة للسلة ليست شراء)';
  end if;
  return new;
end $$;
create trigger v2_supplier_order_guard
  before insert on public.v2_supplier_orders
  for each row execute function public.v2_supplier_order_guard();

-- No forbidden columns can exist on these tables (defence in depth): the
-- schema simply has no place to store cookies/tokens/cards/DOM.
revoke all on function public.v2_supplier_order_guard() from public,anon,authenticated;

alter table public.v2_purchase_lists enable row level security;
alter table public.v2_purchase_list_items enable row level security;
alter table public.v2_purchase_progress enable row level security;
alter table public.v2_supplier_orders enable row level security;

create policy v2_purchase_lists_service on public.v2_purchase_lists for all to service_role using(true) with check(true);
create policy v2_purchase_list_items_service on public.v2_purchase_list_items for all to service_role using(true) with check(true);
create policy v2_purchase_progress_service on public.v2_purchase_progress for all to service_role using(true) with check(true);
create policy v2_supplier_orders_service on public.v2_supplier_orders for all to service_role using(true) with check(true);

create index v2_purchase_list_items_list_idx on public.v2_purchase_list_items(list_id);
create index v2_supplier_orders_list_idx on public.v2_supplier_orders(list_id);

commit;
