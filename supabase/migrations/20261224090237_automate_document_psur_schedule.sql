-- Keep one calendar calculation for manager edits and document-derived schedules.
create function public.write_pv_psur_schedule(p_org_id uuid, p_product_id text, v_psur jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_interval integer;
  v_ibd date;
  v_manual_anchor date;
  v_last_dlp date;
  v_period_start date;
  v_dlp date;
  v_deadline date;
begin
  v_interval := nullif(v_psur ->> 'intervalMonths','')::integer;
  if v_interval is null or v_interval not in (6,12,36,60) then
    return;
  end if;

  v_ibd := nullif(v_psur ->> 'ibd','')::date;
  v_last_dlp := nullif(v_psur ->> 'lastDlp','')::date;
  v_manual_anchor := nullif(v_psur -> 'manualPeriod' ->> 'dlp','')::date;

  if v_last_dlp is not null then
    v_period_start := v_last_dlp;
    v_dlp := (v_last_dlp + make_interval(months => v_interval))::date;
  elsif v_manual_anchor is not null then
    v_period_start := nullif(v_psur -> 'manualPeriod' ->> 'startDate','')::date - 1;
    v_dlp := v_manual_anchor;
  elsif v_ibd is not null then
    for period_index in 1..400 loop
      v_dlp := (v_ibd + make_interval(months => v_interval * period_index))::date;
      exit when v_dlp + case when v_interval > 12 then 90 else 70 end >= current_date;
    end loop;
    v_period_start := (v_dlp - make_interval(months => v_interval))::date;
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
    p_org_id,
    p_product_id,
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
    updated_at = now()
  where public.pv_psur_schedules.configuration_snapshot is distinct from excluded.configuration_snapshot
     or public.pv_psur_schedules.data_lock_point is distinct from excluded.data_lock_point;
end;
$$;

revoke all on function public.write_pv_psur_schedule(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.sync_pv_psur_schedule(p_product_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_product public.pv_products;
begin
  if public.current_staff_role() is distinct from 'PV_MANAGER' then
    raise exception 'Manager permission required to synchronize PSUR schedules' using errcode='42501';
  end if;
  v_org_id := public.current_org_id();
  if v_org_id is null then
    raise exception 'Organisation membership required';
  end if;

  select * into v_product
  from public.pv_products
  where id = p_product_id
    and organization_id = v_org_id
  for update;
  if v_product.id is null then
    raise exception 'Product not found in the current organisation';
  end if;

  perform public.write_pv_psur_schedule(v_org_id, v_product.id, coalesce(v_product.data -> 'psur', '{}'::jsonb));
end;
$$;

-- The worker supplies verbatim excerpts. Require the proposed date to occur in its excerpt.
create function public.psur_source_contains_date(p_quote text, p_date date)
returns boolean language sql stable set search_path = '' as $$
  select regexp_replace(lower(p_quote), '([0-9])(st|nd|rd|th)\y|,', '\1', 'g') ~*
    ('\m(' || to_char(p_date, 'YYYY-MM-DD') || '|' ||
      to_char(p_date, 'FMDD FMMonth YYYY') || '|' ||
      to_char(p_date, 'FMMonth FMDD YYYY') || '|' ||
      to_char(p_date, 'FMDD Mon YYYY') || ')\M')
$$;
revoke all on function public.psur_source_contains_date(text, date) from public, anon, authenticated;

create function public.schedule_from_product_documents(p_org_id uuid, p_product_id text)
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
    return 'EXISTING';
  end if;
  if not values_by_key ? 'psur.intervalMonths' then return 'NEEDS_EVIDENCE'; end if;
  interval_months := (values_by_key->>'psur.intervalMonths')::integer;
  setting := jsonb_build_object('intervalMonths', interval_months);

  if recurring and not historical
    and (values_by_key ? 'psur.ibd' or values_by_key ? 'psur.lastDlp') then
    if values_by_key ? 'psur.ibd' and values_by_key ? 'psur.ibdUnavailableReason' then return 'CONFLICT'; end if;
    setting := setting || jsonb_strip_nulls(jsonb_build_object(
      'ibd', values_by_key->'psur.ibd', 'lastDlp', values_by_key->'psur.lastDlp'));
    sources := sources - array['psur.ibdUnavailableReason', 'psur.manualPeriod.startDate', 'psur.manualPeriod.dlp'];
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
revoke all on function public.schedule_from_product_documents(uuid, text) from public, anon, authenticated;
grant execute on function public.schedule_from_product_documents(uuid, text) to service_role;

create function public.automate_product_document_schedule()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.pv_product_documents d
    where d.id = new.document_id and d.current_version_id = new.document_version_id
      and d.organization_id = new.organization_id and d.product_id = new.product_id
  ) then
    return new;
  end if;
  new.data := new.data || jsonb_build_object('psur_schedule_status',
    public.schedule_from_product_documents(new.organization_id, new.product_id));
  return new;
end;
$$;
revoke all on function public.automate_product_document_schedule() from public, anon, authenticated;
grant execute on function public.automate_product_document_schedule() to service_role;

create trigger automate_product_document_schedule
before update of status on public.pv_product_document_jobs
for each row when (old.status = 'RUNNING' and new.status = 'COMPLETED'
  and new.job_type in ('EXTRACT_CHUNK_EMBED', 'ENRICH_FIELDS'))
execute function public.automate_product_document_schedule();
