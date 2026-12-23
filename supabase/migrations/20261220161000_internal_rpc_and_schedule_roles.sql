-- Internal assessor helper is only called by trusted owner-executed routines.
revoke execute on function public.e2b_c17_assert_actor() from public,anon,authenticated;

-- Calendar configuration is manager-only in the UI and database.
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

