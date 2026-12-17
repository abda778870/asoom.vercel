-- Apply separately after verifying public.app_command(text,jsonb) and backing up.
-- Revert application first. Revoke execute on the new RPC to retire it.
-- Retain request history so a rollout retry cannot forget completed commands.
begin;
create table public.financial_requests (
 actor uuid not null,
 request_id uuid not null,
 operation text not null check (operation in ('payment','expense')),
 fingerprint bytea not null,
 result jsonb not null,
 created_at timestamptz not null default now(),
 primary key(actor,request_id)
);
alter table public.financial_requests enable row level security;
revoke all on public.financial_requests from public,anon,authenticated;

create function public.financial_command(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
 actor_id uuid := auth.uid();
 token uuid := (payload->>'requestId')::uuid;
 previous public.financial_requests;
 digest bytea;
 response jsonb;
 me jsonb;
 amount numeric;
begin
 if token is null or action is null or action not in ('payment','expense')
    or jsonb_typeof(payload->'amount') is distinct from 'number'
    or octet_length(payload::text)>4096 then
   raise exception 'طلب مالي غير صالح';
 end if;
 amount := (payload->>'amount')::numeric;
 if amount<=0 or amount>=100000000000 or amount<>round(amount,2) then
   raise exception 'مبلغ غير صالح';
 end if;
 -- Use the canonical command lock before checking permissions and previous results.
 perform pg_advisory_xact_lock(731904822);
 me:=public.my_profile();
 if not coalesce(me->>'role'='admin' or me->'permissions' @> '{"workAdmin":true}' or
   (action='payment' and me->'permissions' @> '{"payment":true}'),false) then
   raise exception 'لا توجد صلاحية للعملية المالية';
 end if;
 digest:=sha256(convert_to(payload::text,'UTF8'));
 select * into previous from public.financial_requests where actor=actor_id and request_id=token;
 if found then
   if previous.operation<>action or previous.fingerprint<>digest then
     raise exception 'تغيرت بيانات العملية السابقة. راجعي السجل قبل المحاولة';
   end if;
   return previous.result;
 end if;
 response:=public.app_command(action,payload-'requestId');
 insert into public.financial_requests(actor,request_id,operation,fingerprint,result)
 values(actor_id,token,action,digest,response);
 return response;
end $$;
revoke all on function public.financial_command(text,jsonb) from public,anon;
grant execute on function public.financial_command(text,jsonb) to authenticated;
-- Separate non-cash entry point. Keep the old grant until the API rollout is verified.
create function public.business_command(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if action is null or action not in ('order','editOrder','customer','status','batch','deleteOrder',
   'trash','restore','purge','department','deleteDepartment','staff','deleteImage') then
    raise exception 'عملية غير مسموحة';
 end if;
 return public.app_command(action,payload);
end $$;
revoke all on function public.business_command(text,jsonb) from public,anon;
grant execute on function public.business_command(text,jsonb) to authenticated;
commit;
