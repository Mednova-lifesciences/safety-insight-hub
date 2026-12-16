-- Centralized pharmaceutical and medical-device product search profiles.
-- The existing pv_products catalog remains the authoritative product record.

create table if not exists public.pv_product_search_profiles (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  product_id text not null references public.pv_products(id) on delete cascade,
  product_type text not null default 'PHARMACEUTICAL'
    check (product_type in ('PHARMACEUTICAL','MEDICAL_DEVICE')),
  profile jsonb not null default '{}'::jsonb,
  version integer not null default 1,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','ARCHIVED')),
  missing_required_information text[] not null default '{}',
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, product_id, version)
);

create table if not exists public.pv_product_identifiers (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  product_id text not null references public.pv_products(id) on delete cascade,
  identifier_type text not null,
  value text not null,
  jurisdiction text,
  source text,
  verification_status text not null default 'SUGGESTED'
    check (verification_status in ('VERIFIED','SUGGESTED','REJECTED')),
  active boolean not null default true,
  added_by text,
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_pv_product_identifier
  on public.pv_product_identifiers(organization_id, product_id, identifier_type, lower(value));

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

create index if not exists idx_pspf_audit_org_product on public.pv_product_profile_field_audit(organization_id, product_id, created_at desc);

alter table public.pv_product_profile_field_audit enable row level security;

create policy "pspf_audit_org_select" on public.pv_product_profile_field_audit
  for select to authenticated using (organization_id = public.current_org_id());
create policy "pspf_audit_org_insert" on public.pv_product_profile_field_audit
  for insert to authenticated with check (organization_id = public.current_org_id());

create table if not exists public.pv_product_profile_versions (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  product_id text not null references public.pv_products(id) on delete cascade,
  profile_version integer not null,
  snapshot jsonb not null,
  reason text,
  created_by text,
  created_at timestamptz not null default now(),
  unique (organization_id, product_id, profile_version)
);

create table if not exists public.pv_product_monitoring_runs (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  product_id text not null references public.pv_products(id) on delete cascade,
  profile_version integer not null,
  profile_snapshot jsonb not null,
  source_name text not null,
  search_terms text[] not null default '{}',
  search_fields text[] not null default '{}',
  exact_search_query text,
  reporting_period jsonb,
  started_at timestamptz not null,
  completed_at timestamptz,
  source_status text not null,
  records_returned integer not null default 0,
  new_records integer not null default 0,
  duplicates integer not null default 0,
  relevant_matches integer not null default 0,
  uncertain_matches integer not null default 0,
  irrelevant_matches integer not null default 0,
  error_message text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.pv_product_evidence_matches (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  product_id text not null references public.pv_products(id) on delete cascade,
  monitoring_run_id text references public.pv_product_monitoring_runs(id) on delete cascade,
  evidence_id text,
  source_name text not null,
  original_source_record_id text,
  original_url text,
  matched_identifier text,
  identifier_type text,
  match_class text not null check (match_class in ('EXACT_PRODUCT','STRONG_POTENTIAL','RELATED_PRODUCT','UNCERTAIN','IRRELEVANT')),
  match_reason text,
  confidence numeric,
  reviewer_status text not null default 'PENDING_REVIEW'
    check (reviewer_status in ('PENDING_REVIEW','ACCEPTED','REJECTED')),
  reviewer text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_psp_org_product on public.pv_product_search_profiles(organization_id, product_id);
create index if not exists idx_pi_org_product on public.pv_product_identifiers(organization_id, product_id);
create index if not exists idx_pmr_org_product on public.pv_product_monitoring_runs(organization_id, product_id, started_at desc);
create index if not exists idx_pem_org_product on public.pv_product_evidence_matches(organization_id, product_id);

alter table public.pv_product_search_profiles enable row level security;
alter table public.pv_product_identifiers enable row level security;
alter table public.pv_product_profile_versions enable row level security;
alter table public.pv_product_monitoring_runs enable row level security;
alter table public.pv_product_evidence_matches enable row level security;

create policy "psp_org_all" on public.pv_product_search_profiles
  for all to authenticated
  using (organization_id = public.current_org_id())
  with check (organization_id = public.current_org_id());

create policy "pi_org_all" on public.pv_product_identifiers
  for all to authenticated
  using (organization_id = public.current_org_id())
  with check (organization_id = public.current_org_id());

create policy "ppv_org_all" on public.pv_product_profile_versions
  for all to authenticated
  using (organization_id = public.current_org_id())
  with check (organization_id = public.current_org_id());

create policy "pmr_org_all" on public.pv_product_monitoring_runs
  for all to authenticated
  using (organization_id = public.current_org_id())
  with check (organization_id = public.current_org_id());

create policy "pem_org_all" on public.pv_product_evidence_matches
  for all to authenticated
  using (organization_id = public.current_org_id())
  with check (organization_id = public.current_org_id());
