-- Only after all API traffic uses the new RPCs. Before rollback of the API:
-- grant execute on function public.app_command(text,jsonb) to authenticated;
begin;
do $$
begin
 if not has_function_privilege('authenticated','public.financial_command(text,jsonb)','execute')
 or not has_function_privilege('authenticated','public.business_command(text,jsonb)','execute')
 then raise exception 'Apply 005 and verify new API first'; end if;
end $$;
revoke execute on function public.app_command(text,jsonb) from public,anon,authenticated;
commit;
