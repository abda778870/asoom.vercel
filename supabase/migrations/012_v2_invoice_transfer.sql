begin;
-- P06: invoice lifecycle, approved immutable snapshots, transfer proof/review,
-- and atomic idempotent receipt approval.
-- Implements ASOOM-V2-FINANCIAL-POLICY-002. Additive only: no existing table,
-- column, policy or legacy behavior is altered.

-- ── invoices: head record ───────────────────────────────────────────
create table public.v2_invoices (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id),
  currency text not null check(currency in ('YER','SAR','USD')),
  state text not null default 'draft' check(state in ('draft','pending-approval','approved','void')),
  -- approved snapshot is written once on approval and never mutated
  net_total text,           -- exact minor units as string
  gross_total text,
  discount_total text,
  approved_snapshot jsonb,  -- frozen full pricing result
  approved_at timestamptz,
  approved_by uuid references public.profiles(id),
  zero_value_reason text,
  zero_value_authorized_by uuid references public.profiles(id),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  constraint v2_invoice_zero_reason check(
    coalesce(net_total,'1') <> '0' or (
      zero_value_reason is not null
      and length(trim(zero_value_reason)) between 8 and 500
      and zero_value_authorized_by is not null
    )
  ),
  -- An approved or later-voided invoice must carry its frozen snapshot; drafts may not.
  constraint v2_invoice_approved_shape check(
    (state in ('approved','void')) = (approved_at is not null and net_total is not null and approved_snapshot is not null)
  )
);

-- ── invoice lines: permanent lineId, discount shares frozen at approval ──
create table public.v2_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.v2_invoices(id) on delete restrict,
  line_key text not null,     -- permanent lineId used for allocation tie-break
  fee_class text not null default 'product' check(fee_class in ('product','shipping','service')),
  quantity integer not null check(quantity between 1 and 10000),
  gross text not null,
  line_discount text not null default '0',
  invoice_discount_share text not null default '0',
  net text not null,
  position integer not null,
  unique(invoice_id, line_key),
  unique(invoice_id, position)
);

-- ── transfer proofs: submitted != paid ─────────────────────────────
create table public.v2_transfers (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid references public.v2_invoices(id),
  provider_id text not null check(length(trim(provider_id)) between 1 and 200),
  account_id text not null check(length(trim(account_id)) between 1 and 200),
  reference text not null check(length(trim(reference)) between 1 and 200),
  amount text not null check(amount ~ '^[0-9]+$' and amount <> '0'),
  currency text not null check(currency in ('YER','SAR','USD')),
  state text not null default 'submitted'
    check(state in ('submitted','under-review','approved','rejected','reversed')),
  submitted_at timestamptz not null default now(),
  submitted_by uuid not null references public.profiles(id),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id),
  reject_reason text,
  -- duplicate transfer reference blocked per provider + account
  constraint v2_transfer_reference_unique unique(provider_id, account_id, reference)
);

-- ── payment receipts: only from an approved transfer ───────────────
create table public.v2_receipts (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.v2_invoices(id),
  transfer_id uuid not null references public.v2_transfers(id),
  amount text not null check(amount ~ '^[0-9]+$'),
  currency text not null check(currency in ('YER','SAR','USD')),
  excess_liability text not null default '0' check(excess_liability ~ '^[0-9]+$'),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles(id),
  -- one receipt per approved transfer (idempotent)
  constraint v2_receipt_transfer_unique unique(transfer_id),
  constraint v2_receipt_idempotency_unique unique(idempotency_key)
);

-- ── immutable financial audit ──────────────────────────────────────
create table public.v2_financial_audit (
  seq bigserial primary key,
  at timestamptz not null default now(),
  actor uuid not null references public.profiles(id),
  action text not null,
  target_type text not null,
  target_id uuid not null,
  detail jsonb not null default '{}'::jsonb
);

-- Audit rows are append-only: block update/delete like normal activity.
create function public.v2_audit_immutable() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  raise exception 'سجل التدقيق المالي غير قابل للتعديل أو الحذف';
end $$;
create trigger v2_financial_audit_immutable
  before update or delete on public.v2_financial_audit
  for each row execute function public.v2_audit_immutable();

-- Approved invoices cannot be mutated (only void transition allowed on state).
create function public.v2_invoice_approved_immutable() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if old.state = 'approved' and new.state <> 'void' then
    if new.net_total is distinct from old.net_total
       or new.gross_total is distinct from old.gross_total
       or new.discount_total is distinct from old.discount_total
       or new.approved_snapshot is distinct from old.approved_snapshot
       or new.currency is distinct from old.currency then
      raise exception 'لا يمكن تعديل فاتورة معتمدة؛ استخدم الإلغاء أو قيداً عكسياً';
    end if;
  end if;
  return new;
end $$;
create trigger v2_invoice_approved_immutable
  before update on public.v2_invoices
  for each row execute function public.v2_invoice_approved_immutable();

-- Locked invoice lines once approved.
create function public.v2_invoice_lines_locked() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if exists(select 1 from public.v2_invoices i where i.id = coalesce(new.invoice_id, old.invoice_id) and i.state='approved') then
    raise exception 'بنود الفاتورة المعتمدة مقفلة';
  end if;
  return coalesce(new, old);
end $$;
create trigger v2_invoice_lines_locked
  before insert or update or delete on public.v2_invoice_lines
  for each row execute function public.v2_invoice_lines_locked();

-- ── atomic idempotent receipt approval ─────────────────────────────
-- Approves a transfer and creates its receipt in one transaction. Repeated
-- calls with the same idempotency key return the existing receipt; a transfer
-- can never produce two receipts.
create function public.v2_approve_transfer(
  p_transfer_id uuid,
  p_actor uuid,
  p_idempotency_key text
) returns public.v2_receipts language plpgsql security definer set search_path=public,pg_temp as $$
declare t public.v2_transfers; inv public.v2_invoices; r public.v2_receipts; excess text:='0';
begin
  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 8 then
    raise exception 'مفتاح إعادة المحاولة مطلوب';
  end if;
  select * into r from public.v2_receipts where idempotency_key = p_idempotency_key;
  if found then return r; end if;

  select * into t from public.v2_transfers where id = p_transfer_id for update;
  if not found then raise exception 'الحوالة غير موجودة'; end if;
  if t.state <> 'submitted' and t.state <> 'under-review' then
    raise exception 'لا يمكن اعتماد حوالة بحالة %', t.state;
  end if;

  select * into inv from public.v2_invoices where id = t.invoice_id for update;
  if not found or inv.state <> 'approved' then
    raise exception 'الفاتورة يجب أن تكون معتمدة قبل اعتماد الدفع';
  end if;
  if inv.currency <> t.currency then
    raise exception 'عملة الحوالة لا تطابق عملة الفاتورة';
  end if;

  if t.amount::numeric > inv.net_total::numeric then
    excess := (t.amount::numeric - inv.net_total::numeric)::text;
  end if;

  update public.v2_transfers set state='approved', reviewed_at=now(), reviewed_by=p_actor
    where id=t.id and state in ('submitted','under-review');
  if not found then raise exception 'تعذر اعتماد الحوالة'; end if;

  insert into public.v2_receipts(invoice_id, transfer_id, amount, currency, excess_liability, idempotency_key, created_by)
    values(t.invoice_id, t.id, t.amount, t.currency, excess, p_idempotency_key, p_actor)
    returning * into r;

  insert into public.v2_financial_audit(actor, action, target_type, target_id, detail)
    values(p_actor, 'transfer.approve', 'v2_transfers', t.id,
           jsonb_build_object('receipt', r.id, 'excess', excess));

  return r;
end $$;

revoke all on function public.v2_approve_transfer(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.v2_approve_transfer(uuid,uuid,text) to service_role;
revoke all on function public.v2_audit_immutable(),public.v2_invoice_approved_immutable(),public.v2_invoice_lines_locked() from public,anon,authenticated;

-- RLS: service_role only (V2 runtime defaults disabled in production).
alter table public.v2_invoices enable row level security;
alter table public.v2_invoice_lines enable row level security;
alter table public.v2_transfers enable row level security;
alter table public.v2_receipts enable row level security;
alter table public.v2_financial_audit enable row level security;

create policy v2_invoices_service on public.v2_invoices for all to service_role using(true) with check(true);
create policy v2_invoice_lines_service on public.v2_invoice_lines for all to service_role using(true) with check(true);
create policy v2_transfers_service on public.v2_transfers for all to service_role using(true) with check(true);
create policy v2_receipts_service on public.v2_receipts for all to service_role using(true) with check(true);
create policy v2_financial_audit_service on public.v2_financial_audit for insert to service_role with check(true);
create policy v2_financial_audit_read on public.v2_financial_audit for select to service_role using(true);

create index v2_invoices_state_idx on public.v2_invoices(state);
create index v2_invoices_order_idx on public.v2_invoices(order_id);
create index v2_transfers_state_idx on public.v2_transfers(state);
create index v2_transfers_invoice_idx on public.v2_transfers(invoice_id);
create index v2_receipts_invoice_idx on public.v2_receipts(invoice_id);
create index v2_financial_audit_target_idx on public.v2_financial_audit(target_type, target_id);

commit;
