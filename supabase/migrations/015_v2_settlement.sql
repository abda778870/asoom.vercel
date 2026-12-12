begin;
-- P09: supplier documents, cost allocation, returns, refund obligations and
-- the currency wallet ledger. Implements B14-B17. Additive only.

create table public.v2_supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id text not null check(length(trim(supplier_id)) between 1 and 200),
  currency text not null check(currency in ('YER','SAR','USD')),
  invoice_total text not null check(invoice_total ~ '^[0-9]+$'),
  coupon_total text not null default '0' check(coupon_total ~ '^[0-9]+$'),
  matched boolean not null default false,
  difference text not null default '0' check(difference ~ '^[0-9]+$'),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.v2_supplier_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.v2_supplier_invoices(id) on delete cascade,
  line_key text not null check(length(trim(line_key)) between 1 and 200),
  amount text not null check(amount ~ '^[0-9]+$'),
  coupon_share text not null default '0' check(coupon_share ~ '^[0-9]+$'),
  unique(invoice_id, line_key)
);

-- Shared cost allocation: one key per (scope, key) prevents duplicate expense.
create table public.v2_shared_cost_allocations (
  id uuid primary key default gen_random_uuid(),
  scope_key text not null,
  allocation_key text not null check(length(trim(allocation_key)) between 1 and 200),
  amount text not null check(amount ~ '^[0-9]+$'),
  currency text not null check(currency in ('YER','SAR','USD')),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles(id),
  unique(scope_key, allocation_key)
);

-- Return of goods at net customer price (B15).
create table public.v2_returns (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid references public.v2_invoices(id),
  currency text not null check(currency in ('YER','SAR','USD')),
  gross_unit_price text not null check(gross_unit_price ~ '^[0-9]+$'),
  customer_discount_bp integer not null default 0 check(customer_discount_bp between 0 and 10000),
  returned_quantity integer not null check(returned_quantity between 1 and 10000),
  net_unit_price text not null check(net_unit_price ~ '^[0-9]+$'),
  returned_amount text not null check(returned_amount ~ '^[0-9]+$'),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

-- Refund obligations: unique per (side, obligation key) prevents duplicates (B16).
create table public.v2_refund_obligations (
  id uuid primary key default gen_random_uuid(),
  side text not null check(side in ('customer','supplier')),
  obligation_key text not null check(length(trim(obligation_key)) between 1 and 200),
  amount text not null check(amount ~ '^[0-9]+$'),
  currency text not null check(currency in ('YER','SAR','USD')),
  state text not null default 'pending' check(state in ('pending','settled','reversed')),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique(side, obligation_key)
);

-- Currency wallet ledger (B17). Balance is DERIVED from movements, never stored
-- as an editable number.
create table public.v2_wallet_movements (
  seq bigserial primary key,
  currency text not null check(currency in ('YER','SAR','USD')),
  kind text not null check(kind in ('deposit','withdrawal','refund')),
  amount text not null check(amount ~ '^[0-9]+$' and amount <> '0'),
  approval_by uuid references public.profiles(id),
  approval_permission text,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles(id),
  -- withdrawals require explicit approval
  constraint v2_wallet_withdrawal_approval check(
    kind <> 'withdrawal' or (approval_by is not null and approval_permission = 'wallet.withdraw.approve')
  )
);

create function public.v2_wallet_balance(p_currency text)
returns text language sql stable set search_path=public,pg_temp as $$
  select coalesce(sum(case when kind='withdrawal' then -amount::numeric else amount::numeric end),0)::text
  from public.v2_wallet_movements where currency = p_currency
$$;

-- Refuse a withdrawal that would overdraw the currency wallet.
create function public.v2_wallet_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare bal numeric;
begin
  if new.kind = 'withdrawal' then
    select coalesce(sum(case when kind='withdrawal' then -amount::numeric else amount::numeric end),0)
      into bal from public.v2_wallet_movements where currency = new.currency;
    if bal - new.amount::numeric < 0 then
      raise exception 'الرصيد غير كافٍ للسحب';
    end if;
  end if;
  return new;
end $$;
create trigger v2_wallet_guard before insert on public.v2_wallet_movements
  for each row execute function public.v2_wallet_guard();

-- Wallet movements are append-only: no update/delete.
create function public.v2_wallet_immutable() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  raise exception 'حركات المحفظة غير قابلة للتعديل أو الحذف؛ استخدم قيداً عكسياً';
end $$;
create trigger v2_wallet_immutable before update or delete on public.v2_wallet_movements
  for each row execute function public.v2_wallet_immutable();

-- Refund obligations cannot be deleted; settlement is the only transition.
create function public.v2_obligation_immutable() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'التزام الاسترداد غير قابل للحذف';
  end if;
  if old.side <> new.side or old.obligation_key <> new.obligation_key or old.amount <> new.amount then
    raise exception 'لا يمكن تعديل هوية التزام الاسترداد أو مبلغه';
  end if;
  return new;
end $$;
create trigger v2_obligation_immutable before update or delete on public.v2_refund_obligations
  for each row execute function public.v2_obligation_immutable();

revoke all on function public.v2_wallet_guard(), public.v2_wallet_immutable(), public.v2_obligation_immutable() from public,anon,authenticated;
revoke all on function public.v2_wallet_balance(text) from public,anon,authenticated;
grant execute on function public.v2_wallet_balance(text) to service_role;

alter table public.v2_supplier_invoices enable row level security;
alter table public.v2_supplier_invoice_lines enable row level security;
alter table public.v2_shared_cost_allocations enable row level security;
alter table public.v2_returns enable row level security;
alter table public.v2_refund_obligations enable row level security;
alter table public.v2_wallet_movements enable row level security;

create policy v2_supplier_invoices_service on public.v2_supplier_invoices for all to service_role using(true) with check(true);
create policy v2_supplier_invoice_lines_service on public.v2_supplier_invoice_lines for all to service_role using(true) with check(true);
create policy v2_shared_cost_allocations_service on public.v2_shared_cost_allocations for all to service_role using(true) with check(true);
create policy v2_returns_service on public.v2_returns for all to service_role using(true) with check(true);
create policy v2_refund_obligations_service on public.v2_refund_obligations for all to service_role using(true) with check(true);
create policy v2_wallet_movements_service on public.v2_wallet_movements for all to service_role using(true) with check(true);

create index v2_supplier_invoice_lines_invoice_idx on public.v2_supplier_invoice_lines(invoice_id);
create index v2_refund_obligations_state_idx on public.v2_refund_obligations(state);
create index v2_wallet_movements_currency_idx on public.v2_wallet_movements(currency);

commit;
