-- Optional cloud copy of one budget document per signed-in user.
-- Apply this in the Supabase SQL editor. The app does not connect until
-- SUPABASE_URL and SUPABASE_ANON_KEY are set in config.js.
-- Use the anon (publishable) key in the app. Never put a service-role key there.

create table public.budgets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  doc jsonb not null,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint budgets_doc_is_object check (jsonb_typeof(doc) = 'object')
);

create or replace function public.touch_budget_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.touch_budget_updated_at() from public;
revoke all on function public.touch_budget_updated_at() from anon, authenticated;

create trigger budgets_touch_updated_at
  before update on public.budgets
  for each row
  execute function public.touch_budget_updated_at();

alter table public.budgets enable row level security;
alter table public.budgets force row level security;

revoke all on table public.budgets from public;
revoke all on table public.budgets from anon;
grant select, insert, update, delete on table public.budgets to authenticated;
grant select, insert, update, delete on table public.budgets to service_role;

create policy budgets_select_own
  on public.budgets
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy budgets_insert_own
  on public.budgets
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy budgets_update_own
  on public.budgets
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy budgets_delete_own
  on public.budgets
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);
