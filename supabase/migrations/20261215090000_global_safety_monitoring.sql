-- Global literature and public safety monitoring foundation.
-- This migration is prepared but is not applied automatically.

create table if not exists public.pv_external_sources (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  source_key text not null,
  source_name text not null,
  source_category text not null check (source_category in ('SCIENTIFIC_LITERATURE','REGULATORY_SAFETY_UPDATE','PUBLIC_ADVERSE_EVENT','RECALL_FSN','CLINICAL_TRIAL')),
  evidence_class text not null check (evidence_class in ('OFFICIAL_REGULATORY','PEER_REVIEWED_SCIENCE','PASSIVE_SURVEILLANCE','CLINICAL_TRIAL')),
  jurisdiction text not null default 'Global / International',
  enabled boolean not null default true,
  configuration jsonb not null default '{}'::jsonb,
  last_successful_retrieval timestamptz,
  latest_source_update timestamptz,
  next_synchronization timestamptz,
  health_status text not null default 'NOT_CONFIGURED' check (health_status in ('OPERATIONAL','SYNCHRONIZING','TEMPORARILY_UNAVAILABLE','ERROR','STALE','NOT_CONFIGURED')),
  health_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, source_key)
);

create table if not exists public.pv_monitoring_runs (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  product_id text,
  product_name text not null,
  search_profile jsonb not null default '{}'::jsonb,
  exact_search_query text not null,
  source_keys text[] not null default '{}',
  jurisdictions text[] not null default '{}',
  started_at timestamptz not null,
  completed_at timestamptz,
  status text not null check (status in ('RUNNING','COMPLETED','PARTIAL','FAILED')),
  records_retrieved integer not null default 0,
  new_records integer not null default 0,
  duplicate_records integer not null default 0,
  source_status jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.pv_external_evidence (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  product_id text,
  source_id text references public.pv_external_sources(id),
  source_name text not null,
  source_type text not null,
  evidence_class text not null,
  evidence_category text not null,
  source_record_id text,
  original_url text,
  canonical_url text,
  title text not null,
  authors jsonb not null default '[]'::jsonb,
  publisher text,
  abstract text,
  content text,
  doi text,
  pmid text,
  pmcid text,
  jurisdiction text not null default 'Global / International',
  publication_date date,
  regulatory_issue_date date,
  reported_event_date date,
  last_source_update timestamptz,
  retrieved_at timestamptz not null,
  search_query text,
  retrieval_method text,
  full_text_available boolean not null default false,
  extraction_status text not null,
  duplicate_fingerprint text not null,
  product_match_evidence jsonb not null default '{}'::jsonb,
  ai_relevance text,
  ai_rationale text,
  ai_extraction jsonb,
  supporting_excerpts jsonb not null default '[]'::jsonb,
  screening_status text not null default 'PENDING',
  psur_inclusion_status text not null default 'PENDING_REVIEW' check (psur_inclusion_status in ('PENDING_REVIEW','INCLUDE_IN_PSUR','EXCLUDE_FROM_PSUR','CONTEXTUAL_EVIDENCE')),
  signal_status text not null default 'NOT_ASSESSED',
  reviewer text,
  reviewed_at timestamptz,
  exclusion_reason text,
  is_demo boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, duplicate_fingerprint)
);

create index if not exists idx_pv_external_evidence_org_product on public.pv_external_evidence(organization_id, product_id);
create index if not exists idx_pv_external_evidence_source on public.pv_external_evidence(source_name, source_record_id);
create index if not exists idx_pv_external_evidence_status on public.pv_external_evidence(screening_status, psur_inclusion_status, signal_status);
create index if not exists idx_pv_monitoring_runs_org on public.pv_monitoring_runs(organization_id, started_at desc);

alter table public.pv_external_sources enable row level security;
alter table public.pv_monitoring_runs enable row level security;
alter table public.pv_external_evidence enable row level security;

create policy "pv_external_sources_org_select" on public.pv_external_sources
  for select to authenticated using (organization_id = (select organization_id from public.profiles where id = auth.uid()));
create policy "pv_external_sources_org_insert" on public.pv_external_sources
  for insert to authenticated with check (organization_id = (select organization_id from public.profiles where id = auth.uid()));
create policy "pv_external_sources_org_update" on public.pv_external_sources
  for update to authenticated using (organization_id = (select organization_id from public.profiles where id = auth.uid()))
  with check (organization_id = (select organization_id from public.profiles where id = auth.uid()));

create policy "pv_monitoring_runs_org_select" on public.pv_monitoring_runs
  for select to authenticated using (organization_id = (select organization_id from public.profiles where id = auth.uid()));
create policy "pv_monitoring_runs_org_insert" on public.pv_monitoring_runs
  for insert to authenticated with check (organization_id = (select organization_id from public.profiles where id = auth.uid()));

create policy "pv_external_evidence_org_select" on public.pv_external_evidence
  for select to authenticated using (organization_id = (select organization_id from public.profiles where id = auth.uid()));
create policy "pv_external_evidence_org_insert" on public.pv_external_evidence
  for insert to authenticated with check (organization_id = (select organization_id from public.profiles where id = auth.uid()));
create policy "pv_external_evidence_org_update" on public.pv_external_evidence
  for update to authenticated using (organization_id = (select organization_id from public.profiles where id = auth.uid()))
  with check (organization_id = (select organization_id from public.profiles where id = auth.uid()));

create table if not exists public.pv_psur_evidence_snapshots (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  psur_draft_id text not null,
  product_id text,
  report_type text not null,
  reporting_period jsonb not null default '{}'::jsonb,
  data_lock_point text,
  jurisdiction text,
  template_version text not null,
  evidence_selection jsonb not null default '{}'::jsonb,
  search_runs jsonb not null default '[]'::jsonb,
  exclusions jsonb not null default '[]'::jsonb,
  approvals jsonb not null default '[]'::jsonb,
  generated_by text,
  generated_at timestamptz not null default now(),
  document_version text not null,
  immutable_hash text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.pv_psur_evidence_links (
  id text primary key,
  organization_id uuid not null references public.organizations(id),
  snapshot_id text not null references public.pv_psur_evidence_snapshots(id) on delete cascade,
  evidence_id text references public.pv_external_evidence(id),
  signal_id text,
  internal_case_id text,
  psur_section text not null,
  inclusion_status text not null check (inclusion_status in ('INCLUDE_IN_PSUR','CONTEXTUAL_EVIDENCE','EXCLUDE_FROM_PSUR','PENDING_REVIEW')),
  excerpt text,
  original_source_url text,
  retrieval_date timestamptz,
  reviewer text,
  reviewed_at timestamptz,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_pv_psur_evidence_snapshots_org_draft on public.pv_psur_evidence_snapshots(organization_id, psur_draft_id);
create index if not exists idx_pv_psur_evidence_links_snapshot on public.pv_psur_evidence_links(snapshot_id);

alter table public.pv_psur_evidence_snapshots enable row level security;
alter table public.pv_psur_evidence_links enable row level security;

create policy "pv_psur_evidence_snapshots_org" on public.pv_psur_evidence_snapshots
  for all to authenticated
  using (organization_id = (select organization_id from public.profiles where id = auth.uid()))
  with check (organization_id = (select organization_id from public.profiles where id = auth.uid()));

create policy "pv_psur_evidence_links_org" on public.pv_psur_evidence_links
  for all to authenticated
  using (organization_id = (select organization_id from public.profiles where id = auth.uid()))
  with check (organization_id = (select organization_id from public.profiles where id = auth.uid()));
