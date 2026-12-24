-- Commit the scheduled draft and its run together. An interrupted worker can retry.
create function public.create_due_psur_draft(p_organization_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  schedule public.pv_psur_schedules;
  product_data jsonb;
  draft_id text;
  run_id text;
  run_status text := 'SKIPPED';
  approved_inputs jsonb;
  approved_sources jsonb;
  audit_id text;
begin
  select s.* into schedule
  from public.pv_psur_schedules s
  join public.pv_products p on p.id = s.product_id and p.organization_id = s.organization_id
  where s.schedule_status = 'ACTIVE' and s.data_lock_point <= current_date
    and s.reporting_period_start < s.data_lock_point and s.submission_deadline is not null
    and (p_organization_id is null or s.organization_id = p_organization_id)
    and p.data->'ownBrand' = 'true'::jsonb
    and p.data->'psur' = s.configuration_snapshot
    and not exists (
      select 1 from public.pv_psur_schedule_runs r
      where r.organization_id = s.organization_id and r.schedule_id = s.id
        and r.reporting_period_start = s.reporting_period_start and r.data_lock_point = s.data_lock_point
        and r.status in ('DRAFT_CREATED', 'SKIPPED')
    )
  order by s.data_lock_point, s.id
  limit 1 for update of p, s skip locked;

  if not found then return jsonb_build_object('processed', false, 'status', 'NO_DUE_SCHEDULE'); end if;

  select d.id into draft_id from public.pv_psur_drafts d
  where d.organization_id = schedule.organization_id and d.data->>'productId' = schedule.product_id
    and d.data->>'periodStart' = schedule.reporting_period_start::text
    and d.data->>'dlp' = schedule.data_lock_point::text
  order by d.created_at, d.id limit 1;

  if draft_id is null then
    select p.data into product_data from public.pv_products p
    where p.organization_id = schedule.organization_id and p.id = schedule.product_id;

    select coalesce(jsonb_object_agg(f.key, f.value->'value'), '{}'),
      coalesce(jsonb_agg(f.value || jsonb_build_object('inputKey', f.key) order by f.key), '[]')
    into approved_inputs, approved_sources
    from jsonb_each(coalesce(product_data->'documentDraftInputs', '{}')) f
    join public.pv_document_field_targets t on t.key = 'draft.' || f.key
    where jsonb_typeof(f.value->'value') = 'string'
      and nullif(f.value->>'reviewerId', '') is not null and nullif(f.value->>'approvedAt', '') is not null
      and (f.value->>'scope' = 'PRODUCT' or (
        f.value->>'scope' = 'PERIOD' and f.value->>'periodStart' = (schedule.reporting_period_start + 1)::text
        and f.value->>'periodEnd' = schedule.data_lock_point::text
      ));

    draft_id := 'psurdraft-' || gen_random_uuid()::text;
    insert into public.pv_psur_drafts(id, organization_id, data)
    values(draft_id, schedule.organization_id, jsonb_strip_nulls(jsonb_build_object(
      'formatVersion', 2, 'productId', schedule.product_id, 'productName', product_data->>'name',
      'periodStart', schedule.reporting_period_start, 'dlp', schedule.data_lock_point,
      'intervalMonths', schedule.reporting_interval_months, 'ibd', schedule.ibd,
      'ibdUnavailableReason', schedule.configuration_snapshot->>'ibdUnavailableReason',
      'status', 'DRAFT', 'sections', '{}'::jsonb, 'manualCaseIds', '[]'::jsonb,
      'createdBy', 'Scheduled generation', 'createdAt', now(), 'updatedAt', now()
    )) || jsonb_build_object(
      'inputs', jsonb_strip_nulls(jsonb_build_object(
        'mahName', product_data->>'holder', 'activeSubstance', product_data->>'activeIngredient',
        'nafdacRegNo', product_data->>'nafdacRegistrationNumber')) || approved_inputs,
      'documentEvidence', approved_sources
    ));
    run_status := 'DRAFT_CREATED';
    audit_id := 'ae-' || gen_random_uuid()::text;
    insert into public.pv_audit_events(id, organization_id, occurred_at, data)
    values(audit_id, schedule.organization_id, now(), jsonb_build_object(
      'id', audit_id, 'timestamp', now(), 'user', 'Scheduled generation', 'role', 'SYSTEM',
      'action', 'PSUR_DRAFT_CREATED', 'entity', 'PsurDraft', 'entityId', draft_id,
      'reason', 'Scheduled PSUR data lock point reached', 'newValue', schedule.data_lock_point));
  end if;

  insert into public.pv_psur_schedule_runs(
    id, organization_id, schedule_id, product_id, reporting_period_start,
    data_lock_point, submission_deadline, status, draft_id, started_at, completed_at
  ) values (
    'psurr-' || gen_random_uuid()::text, schedule.organization_id, schedule.id, schedule.product_id,
    schedule.reporting_period_start, schedule.data_lock_point, schedule.submission_deadline,
    run_status, draft_id, now(), now()
  )
  on conflict (organization_id, schedule_id, reporting_period_start, data_lock_point)
  do update set status = excluded.status, draft_id = excluded.draft_id, error_message = null,
    started_at = excluded.started_at, completed_at = excluded.completed_at
  returning id into run_id;

  return jsonb_build_object('processed', true, 'schedule_run_id', run_id,
    'draft_id', draft_id, 'status', run_status);
end;
$$;
revoke all on function public.create_due_psur_draft(uuid) from public, anon, authenticated;
grant execute on function public.create_due_psur_draft(uuid) to service_role;

-- Recording a submission advances a configured recurring schedule atomically.
create function public.sync_recorded_psur_submission()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.data->'ownBrand' = 'true'::jsonb and new.data#>>'{psur,lastDlp}' is not null
    and new.data#>>'{psur,intervalMonths}' in ('6', '12', '36', '60') then
    perform public.write_pv_psur_schedule(new.organization_id, new.id, new.data->'psur');
  end if;
  return new;
end;
$$;
revoke all on function public.sync_recorded_psur_submission() from public, anon, authenticated;

create trigger sync_recorded_psur_submission
after update of data on public.pv_products
for each row when (old.data#>>'{psur,lastDlp}' is distinct from new.data#>>'{psur,lastDlp}'
  and new.data#>>'{psur,lastSubmittedOn}' is not null)
execute function public.sync_recorded_psur_submission();
