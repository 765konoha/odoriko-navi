-- ローカルの Postgres で migration を試すための、Supabase の代わり(本番では流さない)
-- anon / authenticated / service_role のロールと auth.uid() を用意する。
-- auth.uid() は `set request.jwt.sub = '<uuid>'` で決める(未設定なら null = ログインしていない)
create extension if not exists pgcrypto;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select current_setting('role', true) $$;
create table if not exists auth.users (id uuid primary key);
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
