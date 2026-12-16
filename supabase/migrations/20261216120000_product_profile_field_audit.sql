create table if not exists public.pv_product_profile_field_audit (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  product_id text not null references public.pv_products(id) on delete cascade,
  profile_version integer,
  field_name text not null,
  identifier_id text,
  action text not null check (action in ('CREATED','UPDATED','REMOVED','VERIFIED','REJECTED','RESTORED')),
  previous_value jsonb,
  new_value jsonb,
  actor text,
  created_at timestamptz not null default now()
);

create index if not exists idx_pspf_audit_org_product
  on public.pv_product_profile_field_audit(organization_id, product_id, created_at desc);

alter table public.pv_product_profile_field_audit enable row level security;

drop policy if exists "pspf_audit_org_select" on public.pv_product_profile_field_audit;
create policy "pspf_audit_org_select" on public.pv_product_profile_field_audit
  for select to authenticated using (organization_id = public.current_org_id());

drop policy if exists "pspf_audit_org_insert" on public.pv_product_profile_field_audit;
create policy "pspf_audit_org_insert" on public.pv_product_profile_field_audit
  for insert to authenticated with check (organization_id = public.current_org_id());
