-- Read only. Public application schema fingerprint, no row values or function bodies returned.
with application_tables as (
 select c.oid,c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind='r'
), manifest as (
 select jsonb_build_object(
 'tables',(select jsonb_agg(jsonb_build_object('name',t.relname,'rls',t.relrowsecurity,'columns',
 (select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum)
 from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=t.oid and a.attnum>0 and not a.attisdropped),
 'constraints',(select jsonb_agg(jsonb_build_array(k.conname,pg_get_constraintdef(k.oid)) order by k.conname) from pg_constraint k where k.conrelid=t.oid and k.contype in ('p','u','c','f','x')),
 'indexes',(select jsonb_agg(pg_get_indexdef(i.indexrelid) order by ic.relname) from pg_index i join pg_class ic on ic.oid=i.indexrelid where i.indrelid=t.oid),
 'triggers',(select jsonb_agg(pg_get_triggerdef(g.oid) order by g.tgname) from pg_trigger g where g.tgrelid=t.oid and not g.tgisinternal),
 'grants',(select jsonb_agg(jsonb_build_array(g.grantee,g.privilege_type) order by g.grantee,g.privilege_type) from information_schema.table_privileges g where g.table_schema='public' and g.table_name=t.relname and g.grantee in ('anon','authenticated','service_role','PUBLIC'))
 ) order by t.relname) from application_tables t),
 'functions',(select jsonb_agg(jsonb_build_array(p.proname,pg_get_function_identity_arguments(p.oid),pg_get_function_result(p.oid),p.prosecdef,p.provolatile,p.proconfig,md5(p.prosrc),p.proacl::text) order by p.proname,pg_get_function_identity_arguments(p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'),
 'policies',(select jsonb_agg(jsonb_build_array(p.tablename,p.policyname,p.permissive,p.roles,p.cmd,p.qual,p.with_check) order by p.tablename,p.policyname) from pg_policies p where p.schemaname='public')
 ) as body
)
select jsonb_build_object('md5',md5(body::text),
 'tables',(select jsonb_object_agg(t->>'name',md5(t::text)) from jsonb_array_elements(body->'tables') t),
 'functions',(select jsonb_object_agg((f->>0)||'('||(f->>1)||')',md5(f::text)) from jsonb_array_elements(body->'functions') f),
 'policies',md5((body->'policies')::text)) as schema_fingerprint from manifest;
