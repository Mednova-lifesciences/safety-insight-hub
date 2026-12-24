-- Retain verbatim IBD-unavailable evidence when a previous submitted DLP anchors recurrence.
create or replace function public.schedule_from_product_documents(p_org_id uuid, p_product_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  product public.pv_products;
  source record;
  values_by_key jsonb := '{}';
  sources jsonb := '{}';
  setting jsonb;
  start_date date;
  dlp date;
  interval_months integer;
  quote text;
  frequency text;
  recurring boolean := false;
  historical boolean := false;
  event_id text;
begin
  select * into product from public.pv_products
  where organization_id = p_org_id and id = p_product_id for update;
  if not found or product.data->'ownBrand' is distinct from 'true'::jsonb then
    return 'NOT_APPLICABLE';
  end if;

  -- Select only current, fully extracted evidence attached to this exact product.
  for source in
    select p.*, d.category, e.extracted_text
    from public.pv_product_document_field_proposals p
    join public.pv_product_documents d
      on d.id = p.document_id and d.current_version_id = p.document_version_id
      and d.organization_id = p_org_id and d.product_id = p_product_id
    join public.pv_product_document_extractions e
      on e.id = p.extraction_id and e.document_id = d.id and e.document_version_id = d.current_version_id
      and e.organization_id = p_org_id and e.product_id = p_product_id
    where p.organization_id = p_org_id and p.product_id = p_product_id
      and d.category in ('NAFDAC_REGISTRATION_CERTIFICATE', 'PREVIOUS_PSUR', 'OTHER')
      and p.target_key in ('psur.intervalMonths', 'psur.ibd', 'psur.lastDlp',
        'psur.manualPeriod.startDate', 'psur.manualPeriod.dlp', 'psur.ibdUnavailableReason')
      and e.extraction_status = 'COMPLETED' and e.conflicts = '[]'::jsonb
      and e.review_status not in ('REJECTED', 'CONFLICT')
      and p.review_status = 'PENDING'
      and (
        (nullif(btrim(product.data->>'nafdacRegistrationNumber'), '') is not null
          and strpos(lower(e.extracted_text), lower(btrim(product.data->>'nafdacRegistrationNumber'))) > 0)
        or (length(btrim(product.data->>'name')) >= 4 and
          strpos(regexp_replace(lower(e.extracted_text), '\s+', ' ', 'g'),
            regexp_replace(lower(btrim(product.data->>'name')), '\s+', ' ', 'g')) > 0)
      )
      and nullif(btrim(p.source_quote), '') is not null
      and not exists (
        select 1 from regexp_split_to_table(p.source_quote, E'\n') as excerpts(excerpt)
        where btrim(excerpt) <> ''
          and strpos(lower(replace(e.extracted_text, '\n', chr(10))), lower(btrim(excerpt))) = 0
      )
    order by p.id
  loop
    quote := regexp_replace(lower(source.source_quote), '\s+', ' ', 'g');
    if source.target_key = 'psur.intervalMonths' then
      frequency := case source.proposed_value
        when '6'::jsonb then '(6|six)[ -]+months?'
        when '12'::jsonb then '(12|twelve)[ -]+months?|1[ -]+year|one[ -]+year|annually'
        when '36'::jsonb then '(36|thirty[ -]six)[ -]+months?|(3|three)[ -]+years?'
        when '60'::jsonb then '(60|sixty)[ -]+months?|(5|five)[ -]+years?'
      end;
      if frequency is null then continue; end if;
      if quote ~ ('\m(every |required at intervals of |submission frequency[: ]+|reporting frequency[: ]+|required reporting interval[: ]+)(' || frequency || ')\M')
        and quote !~ '\m(first|initial|covered|previous|proposed|draft|unless|except|not)\M' then
        recurring := true;
      elsif source.category = 'PREVIOUS_PSUR' and source.extracted_text ~* '\m(first|initial)\s+psur\M'
        and quote ~ ('\m(first|initial) (' || frequency || ')\M') then
        historical := true;
      else
        continue;
      end if;
    elsif source.target_key = 'psur.ibdUnavailableReason' then
      if quote !~ '(international birth date|ibd)[: ]+(nil|not available|unavailable)\M|no international birth date\M' then
        continue;
      end if;
    else
      if (source.proposed_value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then continue; end if;
      begin
        dlp := (source.proposed_value #>> '{}')::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        continue;
      end;
      if not public.psur_source_contains_date(quote, dlp) then continue; end if;
      if source.target_key = 'psur.ibd' then
        if quote !~ '\m(international birth date|ibd|first worldwide authori[sz]ation)\M'
          or quote ~ '\m(nil|unknown|unavailable|proposed|not)\M' or dlp > current_date then continue; end if;
      elsif source.target_key = 'psur.lastDlp' then
        if quote !~ '\m(submitted|filed)\M' or quote !~ '\m(dlp|data lock point)\M'
          or quote ~ '\m(not|unsubmitted|draft|proposed)\M' or dlp > current_date then continue; end if;
      elsif source.category <> 'PREVIOUS_PSUR'
        or source.extracted_text !~* '\m(first|initial)\s+psur\M'
        or quote !~ '\m(period|interval|dlp|data lock point)\M' then
        continue;
      end if;
    end if;
    if values_by_key ? source.target_key
      and values_by_key->source.target_key <> source.proposed_value then
      return 'CONFLICT';
    end if;
    values_by_key := values_by_key || jsonb_build_object(source.target_key, source.proposed_value);
    sources := sources || jsonb_build_object(source.target_key, jsonb_build_object(
      'proposalId', source.id, 'documentId', source.document_id,
      'documentVersionId', source.document_version_id, 'extractionId', source.extraction_id,
      'sourceField', source.source_field, 'sourceQuote', source.source_quote,
      'pageNumber', source.page_number, 'sourceReference', source.source_reference,
      'applicationMethod', 'DOCUMENT_AUTOMATION', 'appliedAt', now()));
  end loop;

  -- Protect approved, partially configured and manually entered schedules.
  if coalesce(nullif(product.data->'psur', 'null'::jsonb), '{}'::jsonb) <> '{}'::jsonb
    or exists (select 1 from public.pv_psur_schedules
      where organization_id = p_org_id and product_id = p_product_id) then
    if product.data#>>'{documentFieldSources,psur.lastDlp,applicationMethod}' = 'DOCUMENT_AUTOMATION'
      and (product.data#>>'{psur,lastDlp}') = (values_by_key->>'psur.lastDlp')
      and product.data#>>'{psur,ibd}' is null
      and nullif(btrim(product.data#>>'{psur,ibdUnavailableReason}'), '') is null
      and not (values_by_key ? 'psur.ibd')
      and sources ? 'psur.ibdUnavailableReason' then
      setting := jsonb_set(product.data->'psur', '{ibdUnavailableReason}',
        sources#>'{psur.ibdUnavailableReason,sourceQuote}');
      perform public.write_pv_psur_schedule(p_org_id, p_product_id, setting);
      update public.pv_products set data = data || jsonb_build_object(
        'psur', setting,
        'documentFieldSources', (data->'documentFieldSources') ||
          jsonb_build_object('psur.ibdUnavailableReason', sources->'psur.ibdUnavailableReason')),
        updated_at = now()
      where organization_id = p_org_id and id = p_product_id;
    end if;
    return 'EXISTING';
  end if;
  if not values_by_key ? 'psur.intervalMonths' then return 'NEEDS_EVIDENCE'; end if;
  interval_months := (values_by_key->>'psur.intervalMonths')::integer;
  setting := jsonb_build_object('intervalMonths', interval_months);

  if recurring and not historical
    and (values_by_key ? 'psur.ibd' or values_by_key ? 'psur.lastDlp') then
    if values_by_key ? 'psur.ibd' and values_by_key ? 'psur.ibdUnavailableReason' then return 'CONFLICT'; end if;
    setting := setting || jsonb_strip_nulls(jsonb_build_object(
      'ibd', values_by_key->'psur.ibd', 'lastDlp', values_by_key->'psur.lastDlp',
      'ibdUnavailableReason', sources#>'{psur.ibdUnavailableReason,sourceQuote}'));
    sources := sources - array['psur.manualPeriod.startDate', 'psur.manualPeriod.dlp'];
  elsif historical and not recurring and not values_by_key ? 'psur.ibd' and not values_by_key ? 'psur.lastDlp'
    and values_by_key ? 'psur.ibdUnavailableReason' then
    start_date := (values_by_key->>'psur.manualPeriod.startDate')::date;
    dlp := (values_by_key->>'psur.manualPeriod.dlp')::date;
    if start_date is null or dlp is null or start_date >= dlp
      or start_date - 1 <> (dlp - make_interval(months => interval_months))::date
      or sources#>>'{psur.manualPeriod.startDate,documentVersionId}' is distinct from sources#>>'{psur.intervalMonths,documentVersionId}'
      or sources#>>'{psur.manualPeriod.dlp,documentVersionId}' is distinct from sources#>>'{psur.intervalMonths,documentVersionId}'
      or sources#>>'{psur.ibdUnavailableReason,documentVersionId}' is distinct from sources#>>'{psur.intervalMonths,documentVersionId}'
    then return 'NEEDS_EVIDENCE'; end if;
    setting := setting || jsonb_build_object(
      'ibdUnavailableReason', values_by_key->'psur.ibdUnavailableReason',
      'manualPeriod', jsonb_build_object('startDate', start_date, 'dlp', dlp,
        'rationale', 'Initial PSUR period explicitly stated in the uploaded report.'));
  else
    return 'NEEDS_EVIDENCE';
  end if;

  perform public.write_pv_psur_schedule(p_org_id, p_product_id, setting);
  update public.pv_products set data = data || jsonb_build_object(
    'psur', setting, 'documentFieldSources', coalesce(data->'documentFieldSources', '{}') || sources),
    updated_at = now()
  where organization_id = p_org_id and id = p_product_id;

  event_id := 'ae-' || gen_random_uuid()::text;
  insert into public.pv_audit_events(id, organization_id, occurred_at, data)
  values (event_id, p_org_id, now(), jsonb_build_object(
    'id', event_id, 'timestamp', now(), 'user', 'Document processing', 'role', 'SYSTEM',
    'action', 'PSUR_SCHEDULE_CREATED_FROM_DOCUMENTS', 'entity', 'Product',
    'entityId', p_product_id, 'newValue', setting, 'sources', sources));
  return 'CREATED';
end;
$$;

-- Provision the queue atomically with the stored document version.
create function public.queue_uploaded_product_document()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and new.current_version_id is not null then
    perform public.enqueue_product_document_processing(new.id, new.current_version_id);
  end if;
  return new;
end;
$$;
revoke all on function public.queue_uploaded_product_document() from public, anon, authenticated;
create trigger queue_uploaded_product_document
after update of current_version_id on public.pv_product_documents
for each row when (old.current_version_id is distinct from new.current_version_id)
execute function public.queue_uploaded_product_document();

-- The dispatcher is database-only. Its short-lived credentials can each be used once.
create extension if not exists pg_net with schema extensions;
revoke all on schema net from public, anon, authenticated;
revoke execute on all functions in schema net from public, anon, authenticated;
create schema if not exists pv_worker;
revoke all on schema pv_worker from public, anon, authenticated;
create table pv_worker.tickets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('DOCUMENT', 'LITERATURE')),
  expires_at timestamptz not null default now() + interval '3 minutes'
);
create table pv_worker.literature_runs (
  organization_id uuid not null,
  product_id text not null,
  week_start date not null,
  attempts integer not null default 0,
  lease_id uuid,
  available_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'QUEUED' check (status in ('QUEUED','RUNNING','FAILED','COMPLETED')),
  primary key (organization_id, product_id, week_start),
  foreign key (product_id, organization_id) references public.pv_products(id, organization_id) on delete cascade
);

create function pv_worker.dispatch(p_org_id uuid, p_kind text)
returns bigint language plpgsql set search_path = '' as $$
declare
  ticket uuid;
begin
  delete from pv_worker.tickets where expires_at <= now();
  if p_kind = 'LITERATURE' then
    insert into pv_worker.literature_runs(organization_id, product_id, week_start)
    select p.organization_id, p.id, date_trunc('week', now() at time zone 'Africa/Lagos')::date
    from public.pv_products p
    where p.organization_id = p_org_id and p.data->'ownBrand' = 'true'::jsonb
      and nullif(btrim(p.data->>'name'), '') is not null
      and p.data->>'name' not ilike '%SYGEN-AUDIT-%'
    on conflict do nothing;
    update pv_worker.literature_runs set status='FAILED', lease_id=null, finished_at=now()
    where organization_id=p_org_id and status='RUNNING' and attempts >= 3 and available_at <= now();
    if not exists (
      select 1 from pv_worker.literature_runs
      where organization_id = p_org_id and status in ('QUEUED','RUNNING','FAILED')
        and attempts < 3 and available_at <= now()
        and week_start = date_trunc('week', now() at time zone 'Africa/Lagos')::date
    ) then return null; end if;
  elsif p_kind = 'DOCUMENT' then
    -- Recover versions saved before queue insertion was made atomic.
    insert into public.pv_product_document_jobs(
      id, organization_id, product_id, document_id, document_version_id, idempotency_key, data
    )
    select 'pdj-' || gen_random_uuid()::text, d.organization_id, d.product_id, d.id, v.id,
      v.id || ':EXTRACT_CHUNK_EMBED', jsonb_build_object('category', d.category)
    from public.pv_product_documents d join public.pv_product_document_versions v
      on v.id = d.current_version_id and v.organization_id = d.organization_id and v.document_id = d.id
    where d.organization_id = p_org_id and v.upload_status = 'UPLOADED'
      and not exists (select 1 from public.pv_product_document_jobs j
        where j.organization_id = d.organization_id and j.idempotency_key = v.id || ':EXTRACT_CHUNK_EMBED')
    on conflict (organization_id, idempotency_key) do nothing;
    update public.pv_product_document_jobs set status='FAILED', error_code='PROCESSING_INTERRUPTED',
      error_message='Automatic processing attempts were exhausted.', updated_at=now()
    where organization_id=p_org_id and status='RUNNING' and attempt_count >= 3
      and started_at <= now() - interval '30 minutes';
    if not exists (
      select 1 from public.pv_product_document_jobs j join public.pv_product_documents d
        on d.organization_id=j.organization_id and d.id=j.document_id and d.current_version_id=j.document_version_id
      where j.organization_id=p_org_id and j.attempt_count < 3 and
        (j.status='QUEUED' or (j.status='FAILED' and j.updated_at <= now() - interval '5 minutes')
          or (j.status='RUNNING' and j.started_at <= now() - interval '30 minutes'))
    ) then return null; end if;
  else
    raise exception 'Unknown scheduled PV task';
  end if;
  insert into pv_worker.tickets (organization_id, kind) values (p_org_id, p_kind) returning id into ticket;
  return net.http_post(
    url := 'https://safety-insight-hub.onrender.com/api/ai/product-documents/worker/scheduled',
    body := jsonb_build_object('ticket', ticket)
  );
end;
$$;

create function public.claim_scheduled_pv_work(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ticket pv_worker.tickets;
  job public.pv_product_document_jobs;
  literature pv_worker.literature_runs;
  product_name text;
begin
  delete from pv_worker.tickets where id=p_ticket and expires_at > now() returning * into ticket;
  if not found then return null; end if;
  if ticket.kind='DOCUMENT' then
    update public.pv_product_document_jobs j set status='RUNNING', worker_id=ticket.id::text,
      attempt_count=j.attempt_count+1, started_at=now(), updated_at=now()
    where j.id=(
      select q.id
      from public.pv_product_document_jobs q join public.pv_product_documents d
        on d.organization_id=q.organization_id and d.id=q.document_id and d.current_version_id=q.document_version_id
      where q.organization_id=ticket.organization_id and q.attempt_count < 3 and
        (q.status='QUEUED' or (q.status='FAILED' and q.updated_at <= now() - interval '5 minutes')
          or (q.status='RUNNING' and q.started_at <= now() - interval '30 minutes'))
      order by q.created_at for update of q skip locked limit 1
    ) returning * into job;
    return jsonb_build_object('kind', 'DOCUMENT', 'job', case when job.id is not null then to_jsonb(job) end);
  end if;
  update pv_worker.literature_runs l set status='RUNNING', lease_id=ticket.id,
    attempts=l.attempts+1, available_at=now() + interval '10 minutes'
  where (l.organization_id, l.product_id, l.week_start)=(
    select q.organization_id,q.product_id,q.week_start from pv_worker.literature_runs q
    join public.pv_products p on p.organization_id=q.organization_id and p.id=q.product_id
    where q.organization_id=ticket.organization_id and q.attempts < 3
      and q.week_start=date_trunc('week', now() at time zone 'Africa/Lagos')::date
      and q.status in ('QUEUED','RUNNING','FAILED') and q.available_at <= now() and p.data->'ownBrand'='true'
    order by q.available_at,q.product_id for update of q skip locked limit 1
  ) returning * into literature;
  if not found then return jsonb_build_object('kind','LITERATURE','job',null); end if;
  select data->>'name' into product_name from public.pv_products
    where organization_id=literature.organization_id and id=literature.product_id;
  return jsonb_build_object('kind','LITERATURE','job',to_jsonb(literature) || jsonb_build_object('product_name',product_name));
end;
$$;
revoke all on function public.claim_scheduled_pv_work(uuid) from public, anon, authenticated;
grant execute on function public.claim_scheduled_pv_work(uuid) to service_role;

-- Persist the run and close its lease in one transaction. Keep prior reviewed articles
-- in their original runs so a repeated search cannot reset a review decision.
create function public.finish_scheduled_literature(p_lease uuid, p_result jsonb, p_success boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  job pv_worker.literature_runs;
  evidence jsonb;
begin
  select * into job from pv_worker.literature_runs where lease_id=p_lease and status='RUNNING' for update;
  if not found then return false; end if;
  select coalesce(jsonb_agg(r.value order by r.ordinality), '[]') into evidence
    from jsonb_array_elements(p_result#>'{response,evidence}') with ordinality r(value,ordinality)
    where not exists (
      select 1 from public.pv_literature_runs l
      cross join lateral jsonb_array_elements(l.data#>'{response,evidence}') old(value)
      where l.organization_id=job.organization_id and l.product_id=job.product_id
        and (old.value->>'internal_id'=r.value->>'internal_id' or
          old.value->>'duplicate_fingerprint'=r.value->>'duplicate_fingerprint')
    );
  insert into public.pv_literature_runs(id,organization_id,product_id,data)
    values('literature-scheduled-' || p_lease::text,job.organization_id,job.product_id,
      jsonb_set(p_result,'{response,evidence}',evidence));
  update pv_worker.literature_runs set lease_id=null,
    status=case when p_success then 'COMPLETED' else 'FAILED' end,
    available_at=now()+interval '15 minutes',
    finished_at=case when p_success or job.attempts >= 3 then now() end
  where lease_id=p_lease;
  return true;
end;
$$;
revoke all on function public.finish_scheduled_literature(uuid,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.finish_scheduled_literature(uuid,jsonb,boolean) to service_role;
