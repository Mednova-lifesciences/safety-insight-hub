create extension if not exists vector;

create table if not exists public.pv_product_document_jobs (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id text not null,
  document_id text not null,
  document_version_id text not null,
  status text not null default 'QUEUED' check (
    status in ('QUEUED','RUNNING','COMPLETED','FAILED','CANCELLED')
  ),
  job_type text not null default 'EXTRACT_CHUNK_EMBED',
  idempotency_key text not null,
  attempt_count integer not null default 0,
  worker_id text,
  started_at timestamptz,
  completed_at timestamptz,
  error_code text,
  error_message text,
  processing_version text not null default '1',
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

create table if not exists public.pv_product_document_extractions (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id text not null,
  document_id text not null,
  document_version_id text not null,
  category text not null,
  extracted_fields jsonb not null default '{}'::jsonb,
  conflicts jsonb not null default '[]'::jsonb,
  extracted_text text,
  extraction_status text not null default 'QUEUED' check (
    extraction_status in ('QUEUED','PROCESSING','COMPLETED','PARTIAL','FAILED','SCANNED_TEXT_NOT_FOUND')
  ),
  source_page_count integer,
  extracted_page_count integer,
  ai_model text,
  prompt_version text,
  confidence numeric,
  content_hash text,
  review_status text not null default 'UNREVIEWED' check (
    review_status in ('UNREVIEWED','APPROVED','REJECTED','CONFLICT')
  ),
  reviewer_id text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, document_version_id)
);

create table if not exists public.pv_product_document_chunks (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id text not null,
  document_id text not null,
  document_version_id text not null,
  chunk_sequence integer not null,
  page_start integer,
  page_end integer,
  section_heading text,
  content text not null,
  content_hash text not null,
  embedding vector(1536),
  embedding_model text,
  embedding_dimension integer,
  processing_version text not null default '1',
  created_at timestamptz not null default now(),
  unique (document_version_id, chunk_sequence),
  unique (document_version_id, content_hash)
);

create table if not exists public.pv_product_document_field_provenance (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id text not null,
  document_id text not null,
  document_version_id text not null,
  field_key text not null,
  original_text text,
  normalized_value jsonb,
  page_number integer,
  section_reference text,
  ai_model text,
  prompt_version text,
  confidence numeric,
  validation_status text not null default 'PENDING' check (
    validation_status in ('PENDING','VALID','INVALID','CONFLICT')
  ),
  reviewer_decision text check (
    reviewer_decision in ('APPROVED','REJECTED','EDITED') or reviewer_decision is null
  ),
  reviewer_id text,
  reviewed_at timestamptz,
  extraction_timestamp timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb,
  unique (organization_id, document_version_id, field_key)
);

create table if not exists public.pv_safety_candidates (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id text,
  document_id text,
  document_version_id text,
  chunk_id text,
  source_type text not null default 'DOCUMENT' check (
    source_type in ('DOCUMENT','LITERATURE','CASE','PREVIOUS_PSUR')
  ),
  finding text not null,
  source_excerpt text,
  page_number integer,
  section_reference text,
  candidate_status text not null default 'CANDIDATE' check (
    candidate_status in ('CANDIDATE','FLAGGED','DISMISSED','UNDER_ASSESSMENT')
  ),
  priority text,
  reviewer_id text,
  reviewer_note text,
  reviewed_at timestamptz,
  confidence numeric,
  ai_model text,
  deduplication_hash text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_pv_safety_candidates_dedup
  on public.pv_safety_candidates(organization_id, deduplication_hash)
  where deduplication_hash is not null;

create table if not exists public.pv_psur_schedules (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id text not null,
  reporting_interval_months integer not null check (reporting_interval_months in (6,12,36,60)),
  ibd date,
  manual_anchor date,
  reporting_period_start date,
  data_lock_point date,
  submission_deadline date,
  schedule_status text not null default 'ACTIVE' check (
    schedule_status in ('ACTIVE','PAUSED','COMPLETED','SUPERSEDED')
  ),
  configuration_snapshot jsonb not null default '{}'::jsonb,
  last_processed_at timestamptz,
  next_scheduled_period jsonb,
  schedule_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, product_id)
);

create table if not exists public.pv_psur_schedule_runs (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  schedule_id text not null references public.pv_psur_schedules(id) on delete cascade,
  product_id text not null,
  reporting_period_start date not null,
  data_lock_point date not null,
  submission_deadline date not null,
  status text not null default 'QUEUED' check (
    status in ('QUEUED','RUNNING','DRAFT_CREATED','FAILED','SKIPPED')
  ),
  draft_id text,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, schedule_id, reporting_period_start, data_lock_point)
);

create index if not exists idx_pv_product_document_jobs_claim
  on public.pv_product_document_jobs(status, created_at);
create index if not exists idx_pv_product_document_chunks_org_product
  on public.pv_product_document_chunks(organization_id, product_id, document_version_id);
create index if not exists idx_pv_safety_candidates_org_product
  on public.pv_safety_candidates(organization_id, product_id, candidate_status);
create index if not exists idx_pv_psur_schedules_due
  on public.pv_psur_schedules(schedule_status, data_lock_point);

create or replace function public.claim_next_product_document_job(p_worker_id text)
returns setof public.pv_product_document_jobs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  return query
  update public.pv_product_document_jobs j
  set status = 'RUNNING',
      worker_id = p_worker_id,
      attempt_count = attempt_count + 1,
      started_at = now(),
      updated_at = now()
  where j.id = (
    select q.id
    from public.pv_product_document_jobs q
    where q.status = 'QUEUED'
       or (q.status = 'FAILED' and q.attempt_count < 3)
    order by q.created_at
    for update skip locked
    limit 1
  )
  returning j.*;
end;
$$;

revoke all on function public.claim_next_product_document_job(text) from public, anon;
grant execute on function public.claim_next_product_document_job(text) to service_role;

create or replace function public.enqueue_product_document_processing(
  p_document_id text,
  p_version_id text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_role text;
  v_document public.pv_product_documents;
  v_version public.pv_product_document_versions;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  v_org_id := public.current_org_id();
  if v_org_id is null then
    raise exception 'Organisation membership required';
  end if;

  select role into v_role
  from public.profiles
  where id = auth.uid()
    and organization_id = v_org_id;
  if v_role not in ('PV_COORDINATOR','PV_MANAGER') then
    raise exception 'Not authorised to process product documents';
  end if;

  select * into v_document
  from public.pv_product_documents
  where id = p_document_id
    and organization_id = v_org_id;
  if v_document.id is null then
    raise exception 'Product document not found';
  end if;

  select * into v_version
  from public.pv_product_document_versions
  where id = p_version_id
    and document_id = p_document_id
    and organization_id = v_org_id
    and upload_status = 'UPLOADED';
  if v_version.id is null then
    raise exception 'Only a completed document version can be processed';
  end if;

  insert into public.pv_product_document_jobs (
    id,
    organization_id,
    product_id,
    document_id,
    document_version_id,
    status,
    job_type,
    idempotency_key,
    data
  )
  values (
    'pdj-' || replace(gen_random_uuid()::text, '-', ''),
    v_org_id,
    v_document.product_id,
    v_document.id,
    v_version.id,
    'QUEUED',
    'EXTRACT_CHUNK_EMBED',
    v_version.id || ':EXTRACT_CHUNK_EMBED',
    jsonb_build_object('category', v_document.category)
  )
  on conflict (organization_id, idempotency_key) do nothing;
end;
$$;

revoke all on function public.enqueue_product_document_processing(text, text) from public, anon;
grant execute on function public.enqueue_product_document_processing(text, text) to authenticated;

create or replace function public.search_product_document_chunks(
  p_query_embedding vector(1536),
  p_organization_id uuid,
  p_product_id text,
  p_match_count integer default 12
)
returns table (
  id text,
  document_id text,
  document_version_id text,
  chunk_sequence integer,
  page_start integer,
  page_end integer,
  section_heading text,
  content text,
  similarity double precision
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id,
         c.document_id,
         c.document_version_id,
         c.chunk_sequence,
         c.page_start,
         c.page_end,
         c.section_heading,
         c.content,
         1 - (c.embedding <=> p_query_embedding) as similarity
  from public.pv_product_document_chunks c
  where c.organization_id = p_organization_id
    and c.product_id = p_product_id
    and c.embedding is not null
  order by c.embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count, 12), 50));
$$;

revoke all on function public.search_product_document_chunks(vector(1536), uuid, text, integer) from public, anon;
grant execute on function public.search_product_document_chunks(vector(1536), uuid, text, integer) to service_role;

create index if not exists idx_pv_product_document_chunks_embedding
  on public.pv_product_document_chunks
  using hnsw (embedding vector_cosine_ops);

alter table public.pv_product_document_jobs enable row level security;
alter table public.pv_product_document_extractions enable row level security;
alter table public.pv_product_document_chunks enable row level security;
alter table public.pv_product_document_field_provenance enable row level security;
alter table public.pv_safety_candidates enable row level security;
alter table public.pv_psur_schedules enable row level security;
alter table public.pv_psur_schedule_runs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'pv_product_document_jobs'
      and policyname = 'pv_product_document_jobs_org'
  ) then
    create policy pv_product_document_jobs_org
    on public.pv_product_document_jobs for select to authenticated
    using (organization_id = public.current_org_id());
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'pv_product_document_extractions'
      and policyname = 'pv_product_document_extractions_org'
  ) then
    create policy pv_product_document_extractions_org
    on public.pv_product_document_extractions for select to authenticated
    using (organization_id = public.current_org_id());
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'pv_product_document_chunks'
      and policyname = 'pv_product_document_chunks_org'
  ) then
    create policy pv_product_document_chunks_org
    on public.pv_product_document_chunks for select to authenticated
    using (organization_id = public.current_org_id());
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'pv_product_document_field_provenance'
      and policyname = 'pv_product_document_field_provenance_org'
  ) then
    create policy pv_product_document_field_provenance_org
    on public.pv_product_document_field_provenance for select to authenticated
    using (organization_id = public.current_org_id());
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'pv_safety_candidates'
      and policyname = 'pv_safety_candidates_org'
  ) then
    create policy pv_safety_candidates_org
    on public.pv_safety_candidates for select to authenticated
    using (organization_id = public.current_org_id());
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'pv_psur_schedules'
      and policyname = 'pv_psur_schedules_org'
  ) then
    create policy pv_psur_schedules_org
    on public.pv_psur_schedules for select to authenticated
    using (organization_id = public.current_org_id());
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'pv_psur_schedule_runs'
      and policyname = 'pv_psur_schedule_runs_org'
  ) then
    create policy pv_psur_schedule_runs_org
    on public.pv_psur_schedule_runs for select to authenticated
    using (organization_id = public.current_org_id());
  end if;
end $$;
