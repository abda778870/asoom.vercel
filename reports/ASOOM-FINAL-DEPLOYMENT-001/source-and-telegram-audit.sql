-- Read-only investigation. No backup export, no credentials or personal records returned.
-- Use only against the existing project whose identity is being verified.
-- One JSON result because the connector returns the final SELECT result only.
begin transaction isolation level repeatable read read only;
select jsonb_build_object(
  'table_inventory', (
    select jsonb_agg(jsonb_build_object('schema',schemaname,'table',relname,'estimated_rows',n_live_tup)
                     order by schemaname,relname)
    from pg_stat_user_tables
  ),
  'media_archive', (
    select jsonb_build_object('total',count(*),'with_file_id',count(file_id),'with_bot_id',count(bot_id),
      'with_message_id',count(message_id),'sent',count(*) filter(where status='sent'),
      'storage_purged',count(*) filter(where storage_purged)) from public.media_archive
  ),
  'telegram_settings', (
    select jsonb_build_object('rows',count(*),
      'with_encrypted_value',count(*) filter(where length(encrypted_value)>0))
    from public.integration_settings where id='telegram'
  ),
  'orders', (
    select jsonb_build_object('total_including_trash',count(*),'trashed',count(*) filter(where deleted_at is not null),
      'with_order_image',count(*) filter(where image is not null),
      'with_item_image_field',count(*) filter(where items::text like '%"image"%')) from public.orders
  ),
  'customers', (
    select jsonb_build_object('total_including_trash',count(*),'trashed',count(*) filter(where deleted_at is not null))
    from public.customers
  ),
  'payments', (
    select jsonb_build_object('total',count(*),'with_receipt',count(*) filter(where receipt is not null))
    from public.payments
  ),
  'profiles', (select count(*) from public.profiles),
  'auth_users', (select count(*) from auth.users),
  'public_functions', (
    select jsonb_agg(p.proname order by p.proname) from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('load_app','my_profile','export_business_snapshot','restore_business_snapshot','media_record_available','media_path_in_use')
  ),
  'load_app_definition', (
    select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='load_app' limit 1
  )
) as source_audit;
commit;
