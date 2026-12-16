create table if not exists public.pv_literature_runs (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pv_literature_runs_org_product_created
  on public.pv_literature_runs(organization_id, product_id, created_at desc);

alter table public.pv_literature_runs enable row level security;

drop trigger if exists trg_set_org_id on public.pv_literature_runs;
create trigger trg_set_org_id before insert on public.pv_literature_runs
  for each row execute function public.set_pv_organization_id();

drop policy if exists org_isolation_select on public.pv_literature_runs;
create policy org_isolation_select on public.pv_literature_runs
  for select to authenticated using (organization_id = public.current_org_id());

drop policy if exists org_isolation_insert on public.pv_literature_runs;
create policy org_isolation_insert on public.pv_literature_runs
  for insert to authenticated with check (organization_id = public.current_org_id());

drop policy if exists org_isolation_update on public.pv_literature_runs;
create policy org_isolation_update on public.pv_literature_runs
  for update to authenticated
  using (organization_id = public.current_org_id())
  with check (organization_id = public.current_org_id());

drop policy if exists org_isolation_delete on public.pv_literature_runs;
create policy org_isolation_delete on public.pv_literature_runs
  for delete to authenticated using (organization_id = public.current_org_id());

revoke all on public.pv_literature_runs from anon;
grant select, insert, update, delete on public.pv_literature_runs to authenticated;
