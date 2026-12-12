-- OFFLINE RECOVERY ONLY: effective grants observed in the original Supabase catalog.
-- This is NOT a production migration and must not be applied by db:migrate.
-- Supabase's default service-role privileges are broader than standalone PostgreSQL defaults.
grant all privileges on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;
