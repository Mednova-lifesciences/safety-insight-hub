create table if not exists public.pv_product_document_review_actions (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  extraction_id text not null,
  document_id text not null,
  document_version_id text not null,
  field_key text not null,
  action text not null check (action in ('APPROVED','REJECTED','EDITED')),
  proposed_value jsonb,
  approved_value jsonb,
  reason text,
  reviewer_id text not null,
  reviewer_name text,
  created_at timestamptz not null default now(),
  unique (organization_id, extraction_id, field_key, id)
);

alter table public.pv_product_document_review_actions enable row level security;

drop policy if exists pv_product_document_review_actions_org on public.pv_product_document_review_actions;
create policy pv_product_document_review_actions_org
on public.pv_product_document_review_actions for select to authenticated
using (organization_id = public.current_org_id());

alter table public.pv_safety_candidates
  add column if not exists existing_signal_id text,
  add column if not exists assigned_reviewer_id text,
  add column if not exists priority text,
  add column if not exists source_reference jsonb not null default '{}'::jsonb;

create index if not exists idx_pv_safety_candidates_existing_signal
  on public.pv_safety_candidates(existing_signal_id)
  where existing_signal_id is not null;

create or replace function public.review_product_document_field(
  p_extraction_id text,
  p_field_key text,
  p_action text,
  p_approved_value jsonb default null,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_role text;
  v_extraction public.pv_product_document_extractions;
  v_action text;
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
  where id = auth.uid() and organization_id = v_org_id;
  if v_role not in ('PV_COORDINATOR','PV_MANAGER') then
    raise exception 'Not authorised to review extracted product fields';
  end if;
  v_action := upper(trim(p_action));
  if v_action not in ('APPROVED','REJECTED','EDITED') then
    raise exception 'Invalid review action';
  end if;

  select * into v_extraction
  from public.pv_product_document_extractions
  where id = p_extraction_id
    and organization_id = v_org_id
  for update;
  if v_extraction.id is null then
    raise exception 'Extraction not found in the current organisation';
  end if;

  insert into public.pv_product_document_field_provenance (
    id,
    organization_id,
    product_id,
    document_id,
    document_version_id,
    field_key,
    normalized_value,
    validation_status,
    reviewer_decision,
    reviewer_id,
    reviewed_at
  )
  values (
    'pdfp-' || replace(gen_random_uuid()::text, '-', ''),
    v_org_id,
    v_extraction.product_id,
    v_extraction.document_id,
    v_extraction.document_version_id,
    p_field_key,
    case when v_action = 'REJECTED' then null else coalesce(p_approved_value, (v_extraction.extracted_fields -> p_field_key)) end,
    case when v_action = 'REJECTED' then 'INVALID' else 'VALID' end,
    v_action,
    auth.uid()::text,
    now()
  )
  on conflict (organization_id, document_version_id, field_key)
  do update set
    normalized_value = excluded.normalized_value,
    validation_status = excluded.validation_status,
    reviewer_decision = excluded.reviewer_decision,
    reviewer_id = excluded.reviewer_id,
    reviewed_at = excluded.reviewed_at,
    data = excluded.data;

  insert into public.pv_product_document_review_actions (
    id,
    organization_id,
    extraction_id,
    document_id,
    document_version_id,
    field_key,
    action,
    proposed_value,
    approved_value,
    reason,
    reviewer_id,
    reviewer_name
  )
  values (
    'pdra-' || replace(gen_random_uuid()::text, '-', ''),
    v_org_id,
    v_extraction.id,
    v_extraction.document_id,
    v_extraction.document_version_id,
    p_field_key,
    v_action,
    v_extraction.extracted_fields -> p_field_key,
    case when v_action = 'REJECTED' then null else coalesce(p_approved_value, v_extraction.extracted_fields -> p_field_key) end,
    nullif(trim(coalesce(p_reason,'')), ''),
    auth.uid()::text,
    (select name from public.profiles where id = auth.uid())
  );
end;
$$;

revoke all on function public.review_product_document_field(text, text, text, jsonb, text) from public, anon;
grant execute on function public.review_product_document_field(text, text, text, jsonb, text) to authenticated;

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
       or (q.status = 'RUNNING' and q.started_at < now() - interval '30 minutes')
    order by q.created_at
    for update skip locked
    limit 1
  )
  returning j.*;
end;
$$;

revoke all on function public.claim_next_product_document_job(text) from public, anon;
grant execute on function public.claim_next_product_document_job(text) to service_role;

create or replace function public.sync_pv_psur_schedule(p_product_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_product public.pv_products;
  v_psur jsonb;
  v_interval integer;
  v_ibd date;
  v_manual_anchor date;
  v_last_dlp date;
  v_period_start date;
  v_dlp date;
  v_deadline date;
begin
  v_org_id := public.current_org_id();
  if v_org_id is null then
    raise exception 'Organisation membership required';
  end if;

  select * into v_product
  from public.pv_products
  where id = p_product_id
    and organization_id = v_org_id;
  if v_product.id is null then
    raise exception 'Product not found in the current organisation';
  end if;

  v_psur := coalesce(v_product.data -> 'psur', '{}'::jsonb);
  v_interval := nullif(v_psur ->> 'intervalMonths','')::integer;
  if v_interval is null or v_interval not in (6,12,36,60) then
    return;
  end if;

  v_ibd := nullif(v_psur ->> 'ibd','')::date;
  v_last_dlp := nullif(v_psur ->> 'lastDlp','')::date;
  v_manual_anchor := nullif(v_psur ->> 'manualPeriod' ->> 'dlp','')::date;

  if v_last_dlp is not null then
    v_period_start := v_last_dlp;
    v_dlp := (v_last_dlp + make_interval(months => v_interval))::date;
  elsif v_manual_anchor is not null then
    v_period_start := nullif(v_psur ->> 'manualPeriod' ->> 'startDate','')::date;
    v_dlp := v_manual_anchor;
  elsif v_ibd is not null then
    v_period_start := v_ibd;
    v_dlp := (v_ibd + make_interval(months => v_interval))::date;
  else
    return;
  end if;

  v_deadline := v_dlp + case when v_interval > 12 then 90 else 70 end;

  insert into public.pv_psur_schedules (
    id,
    organization_id,
    product_id,
    reporting_interval_months,
    ibd,
    manual_anchor,
    reporting_period_start,
    data_lock_point,
    submission_deadline,
    configuration_snapshot
  )
  values (
    'psurs-' || replace(gen_random_uuid()::text, '-', ''),
    v_org_id,
    v_product.id,
    v_interval,
    v_ibd,
    v_manual_anchor,
    v_period_start,
    v_dlp,
    v_deadline,
    v_psur
  )
  on conflict (organization_id, product_id)
  do update set
    reporting_interval_months = excluded.reporting_interval_months,
    ibd = excluded.ibd,
    manual_anchor = excluded.manual_anchor,
    reporting_period_start = excluded.reporting_period_start,
    data_lock_point = excluded.data_lock_point,
    submission_deadline = excluded.submission_deadline,
    configuration_snapshot = excluded.configuration_snapshot,
    schedule_version = public.pv_psur_schedules.schedule_version + 1,
    updated_at = now();
end;
$$;

revoke all on function public.sync_pv_psur_schedule(text) from public, anon;
grant execute on function public.sync_pv_psur_schedule(text) to authenticated;
