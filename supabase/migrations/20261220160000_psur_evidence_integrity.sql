-- Preserve approved provenance; direct clients cannot manufacture approval records.
create or replace function public.guard_document_approved_inputs() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if current_user='authenticated' then
  if tg_op='INSERT' then
   if new.data ? 'documentDraftInputs' or new.data ? 'documentFieldSources' then
    raise exception 'Document evidence must be applied through review' using errcode='42501';end if;
  elsif new.data->'documentDraftInputs' is distinct from old.data->'documentDraftInputs'
     or new.data->'documentFieldSources' is distinct from old.data->'documentFieldSources' then
   raise exception 'Document evidence must be applied through review' using errcode='42501';
  end if;
 end if;
 return new;
end $$;

create function public.guard_psur_document_evidence() returns trigger
language plpgsql security invoker set search_path='' as $$
declare item jsonb; approved jsonb; k text; previous jsonb:='[]'::jsonb;
begin
 if current_user<>'authenticated' then return new;end if;
 if tg_op='UPDATE' and new.data->>'productId' is not distinct from old.data->>'productId'
  and new.data->>'periodStart' is not distinct from old.data->>'periodStart'
  and new.data->>'dlp' is not distinct from old.data->>'dlp' then
  previous:=coalesce(old.data->'documentEvidence','[]'::jsonb);
 end if;
 select p.data->'documentDraftInputs' into approved from public.pv_products p
 where p.id=new.data->>'productId' and p.organization_id=new.organization_id;
 for item in select value from jsonb_array_elements(coalesce(new.data->'documentEvidence','[]'::jsonb)) loop
  if previous @> jsonb_build_array(item) and exists(select 1 from jsonb_array_elements(previous) as x(value) where x.value=item) then continue;end if;
  k:=item->>'inputKey';
  if k is null or approved->k is null or (item-'inputKey') is distinct from approved->k
   or nullif(item->>'reviewerId','') is null or nullif(item->>'approvedAt','') is null
   or coalesce(item->>'scope','') not in ('PRODUCT','PERIOD')
   or (item->>'scope'='PERIOD' and (item->>'periodStart' is distinct from ((new.data->>'periodStart')::date+1)::text or item->>'periodEnd' is distinct from new.data->>'dlp')) then
   raise exception 'PSUR document provenance must match approved product evidence and reporting period' using errcode='42501';
  end if;
 end loop;
 return new;
end $$;
create trigger zz_guard_psur_document_evidence before insert or update on public.pv_psur_drafts for each row execute function public.guard_psur_document_evidence();
revoke execute on function public.guard_psur_document_evidence() from public,anon,authenticated;

-- Browser-created snapshots contain the exact serialized bytes hashed by
-- Web Crypto. Trusted scheduled generation uses a separate server format.
create function public.guard_psur_snapshot_insert() returns trigger
language plpgsql security invoker set search_path='' as $$
declare payload jsonb; raw text; draft jsonb;
begin
 if current_user<>'authenticated' then return new;end if;
 if new.document_version<>'draft-facts-v1' or jsonb_typeof(new.evidence_selection)<>'string' then
  raise exception 'Invalid interactive snapshot format' using errcode='22023';end if;
 raw:=new.evidence_selection#>>'{}';payload:=raw::jsonb;
 select d.data into draft from public.pv_psur_drafts d where d.id=new.psur_draft_id and d.organization_id=new.organization_id;
 if draft is null or new.immutable_hash is distinct from encode(sha256(convert_to(raw,'UTF8')),'hex')
  or new.product_id is distinct from draft->>'productId'
  or payload->>'draftId' is distinct from new.psur_draft_id
  or payload->>'productId' is distinct from new.product_id
  or payload->>'periodStart' is distinct from draft->>'periodStart'
  or payload->>'dlp' is distinct from draft->>'dlp'
  or new.data_lock_point is distinct from draft->>'dlp'
  or new.reporting_period is distinct from jsonb_build_object('periodStart',draft->>'periodStart','dlp',draft->>'dlp')
  or new.data->>'immutableHash' is distinct from new.immutable_hash
  or new.data->>'productId' is distinct from new.product_id
  or new.data->'reportingPeriod' is distinct from new.reporting_period
  or new.template_version is distinct from payload->>'templateVersion'
  or new.data->>'templateVersion' is distinct from new.template_version
  or coalesce(payload->'documentEvidence','[]'::jsonb) is distinct from coalesce(draft->'documentEvidence','[]'::jsonb) then
   raise exception 'Snapshot hash or draft evidence scope does not match' using errcode='23514';
 end if;
 new.generated_by:=auth.uid()::text;new.generated_at:=now();
 return new;
end $$;
create trigger zz_guard_psur_snapshot_insert before insert on public.pv_psur_evidence_snapshots for each row execute function public.guard_psur_snapshot_insert();
revoke execute on function public.guard_psur_snapshot_insert() from public,anon,authenticated;

create function public.guard_psur_snapshot_reference() returns trigger
language plpgsql security invoker set search_path='' as $$
declare ref jsonb:=new.data->'evidenceSnapshot'; payload jsonb;
begin
 if current_user<>'authenticated' or ref is null or ref='null'::jsonb then return new;end if;
 if tg_op='UPDATE' and ref is not distinct from old.data->'evidenceSnapshot'
  and new.data->'facts' is not distinct from old.data->'facts'
  and new.data->'documentEvidence' is not distinct from old.data->'documentEvidence'
  and new.data->'approvedExternalEvidence' is not distinct from old.data->'approvedExternalEvidence'
  and new.data->'literatureSearchHistory' is not distinct from old.data->'literatureSearchHistory'
  and new.data->>'productId' is not distinct from old.data->>'productId'
  and new.data->>'periodStart' is not distinct from old.data->>'periodStart'
  and new.data->>'dlp' is not distinct from old.data->>'dlp' then return new;end if;
 select (s.evidence_selection#>>'{}')::jsonb into payload from public.pv_psur_evidence_snapshots s
 where s.organization_id=new.organization_id and s.psur_draft_id=new.id and s.product_id=new.data->>'productId'
 and s.immutable_hash=ref->>'immutableHash' and s.data=ref and s.document_version='draft-facts-v1'
 order by s.created_at desc limit 1;
 if payload is null or payload->'facts' is distinct from new.data->'facts'
 or coalesce(payload->'documentEvidence','[]'::jsonb) is distinct from coalesce(new.data->'documentEvidence','[]'::jsonb)
 or coalesce(payload->'approvedExternalEvidence','[]'::jsonb) is distinct from coalesce(new.data->'approvedExternalEvidence','[]'::jsonb)
 or coalesce(payload->'literatureSearchHistory','[]'::jsonb) is distinct from coalesce(new.data->'literatureSearchHistory','[]'::jsonb)
 or payload->>'periodStart' is distinct from new.data->>'periodStart' or payload->>'dlp' is distinct from new.data->>'dlp' then
  raise exception 'Refresh the evidence snapshot when its underlying data changes' using errcode='23514';
 end if;
 return new;
end $$;
create trigger zz_guard_psur_snapshot_reference before insert or update on public.pv_psur_drafts for each row execute function public.guard_psur_snapshot_reference();
revoke execute on function public.guard_psur_snapshot_reference() from public,anon,authenticated;
