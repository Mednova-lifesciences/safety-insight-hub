-- Reviewed exclusions are manager decisions, not arbitrary client JSON.
-- Existing snapshots and drafts remain intact until a scope change is saved.
create function public.guard_psur_case_scope() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  ids jsonb := coalesce(nullif(new.data->'excludedCaseIds', 'null'::jsonb), '[]'::jsonb);
  previous_ids jsonb := '[]'::jsonb;
  reason text := btrim(coalesce(new.data->>'caseExclusionReason', ''));
begin
  if current_user <> 'authenticated' then return new; end if;
  if jsonb_typeof(ids) <> 'array' then
    raise exception 'Case exclusions must be an array' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    previous_ids := coalesce(nullif(old.data->'excludedCaseIds', 'null'::jsonb), '[]'::jsonb);
    if ids = previous_ids and reason = btrim(coalesce(old.data->>'caseExclusionReason', '')) then return new; end if;
  elsif ids = '[]'::jsonb and reason = '' then return new;
  end if;
  if public.current_staff_role() is distinct from 'PV_MANAGER' then
    raise exception 'Only a PV Manager can change PSUR case exclusions' using errcode = '42501';
  end if;
  if new.data->>'status' is distinct from 'DRAFT' or
     (tg_op = 'UPDATE' and old.data->>'status' is distinct from 'DRAFT') then
    raise exception 'Only an editable draft can change its case scope' using errcode = '42501';
  end if;
  if jsonb_array_length(ids) > 0 and
     (jsonb_typeof(new.data->'caseExclusionReason') is distinct from 'string' or length(reason) < 10) then
    raise exception 'Record a case exclusion reason of at least 10 characters' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(ids) item
    where jsonb_typeof(item) <> 'string' or not exists (
      select 1 from public.pv_cases c
      join public.pv_products p on p.id = new.data->>'productId' and p.organization_id = new.organization_id
      where c.id = item#>>'{}' and c.organization_id = new.organization_id
        and (case when nullif(c.data->>'productId', '') is not null
          then c.data->>'productId' = p.id
          else lower(btrim(c.data->>'product')) = lower(btrim(p.data->>'name')) end)
    )
  ) then
    raise exception 'Excluded cases must belong to this draft product and organization' using errcode = '23503';
  end if;
  -- Invalidate stale evidence even when a caller omitted the client-side reset.
  new.data := new.data - 'facts' - 'evidenceSnapshot';
  new.data := jsonb_set(new.data, '{sections}', coalesce((
    select jsonb_object_agg(key, value - 'reviewed')
    from jsonb_each(coalesce(new.data->'sections', '{}'::jsonb))
  ), '{}'::jsonb));
  return new;
end $$;
create trigger zz_guard_psur_case_scope
before insert or update of data on public.pv_psur_drafts
for each row execute function public.guard_psur_case_scope();
revoke execute on function public.guard_psur_case_scope() from public, anon, authenticated;
