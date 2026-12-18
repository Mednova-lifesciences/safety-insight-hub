-- Calendar choices require an explicit manager rationale.
create or replace function public.apply_product_document_proposal(
 p_proposal_id text, p_action text, p_expected_current_value jsonb,
 p_edited_value jsonb default null, p_reason text default null,
 p_period_start date default null, p_period_end date default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 org uuid; actor text; role_name text; proposal public.pv_product_document_field_proposals;
 target jsonb; domain_name text; target_path text[]; dtype text; current_value jsonb;
 chosen jsonb; product public.pv_products; profile_row public.pv_product_search_profiles;
 before_data jsonb; next_data jsonb; next_profile jsonb; profile_id text; profile_version int; profile_missing text[];
 review_action text; audit_id text; evidence jsonb; ready boolean;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 org:=public.current_org_id();
 select role,coalesce(full_name,email,auth.uid()::text) into role_name,actor from public.profiles where id=auth.uid() and organization_id=org;
 if role_name is distinct from 'PV_MANAGER' then raise exception 'Only a PV Manager can apply document evidence'; end if;
 if p_action is null or p_action not in ('APPROVED','EDITED','REJECTED') then raise exception 'Invalid review action'; end if;
 select * into proposal from public.pv_product_document_field_proposals where id=p_proposal_id and organization_id=org for update;
 if not found then raise exception 'Document proposal not found in this organization'; end if;
 if not exists(select 1 from public.pv_product_documents d where d.id=proposal.document_id and d.organization_id=org
 and d.current_version_id=proposal.document_version_id and d.product_id=proposal.product_id) then
 raise exception 'The source document has a newer version; refresh and review its current evidence'; end if;
 select definition into target from public.pv_document_field_targets where key=proposal.target_key;
 domain_name:=target->>'domain'; dtype:=target->>'valueType';
 select array_agg(value) into target_path from jsonb_array_elements_text(target->'path');
 select * into product from public.pv_products where id=proposal.product_id and organization_id=org for update;
 before_data:=coalesce(product.data,'{}'); next_data:=before_data;
 select * into profile_row from public.pv_product_search_profiles where product_id=product.id and organization_id=org and status='ACTIVE' order by version desc limit 1 for update;
 if domain_name='catalog' then current_value:=before_data#>target_path;
 elsif domain_name='profile' then current_value:=profile_row.profile#>target_path;
 elsif domain_name='psur' then current_value:=before_data#>(array['psur']||target_path);
 elsif domain_name='draft' then current_value:=before_data#>(array['documentDraftInputs',target_path[1],'value']);
 else raise exception 'Unsupported application destination'; end if;
 if proposal.review_status='APPLIED' then
  return jsonb_build_object('status','ALREADY_APPLIED','targetKey',proposal.target_key,'value',current_value);
 end if;
 if proposal.review_status='REJECTED' and p_action<>'REJECTED' then raise exception 'Rejected proposal must be regenerated before applying'; end if;
 if p_action<>'REJECTED' then
  if coalesce(current_value,'null'::jsonb) is distinct from coalesce(p_expected_current_value,'null'::jsonb) then
   raise exception 'The current value changed after this preview. Refresh and review again'; end if;
  chosen:=case when p_action='EDITED' then p_edited_value else proposal.proposed_value end;
  if chosen is null or chosen='null'::jsonb or chosen='""'::jsonb or chosen='[]'::jsonb then raise exception 'An empty value cannot be applied'; end if;
  if domain_name='psur' and nullif(trim(p_reason),'') is null then raise exception 'Record the manager rationale for the PSUR schedule decision'; end if;
  if p_action='EDITED' and nullif(trim(p_reason),'') is null then raise exception 'Explain why the extracted value was edited'; end if;
  if current_value is not null and current_value not in ('null'::jsonb,'""'::jsonb,'[]'::jsonb) and current_value<>chosen and nullif(trim(p_reason),'') is null then
   raise exception 'A reason is required before replacing an existing value'; end if;
  if dtype in ('string','date') and jsonb_typeof(chosen)<>'string' then raise exception 'Expected a text value'; end if;
  if dtype='array' and (jsonb_typeof(chosen)<>'array' or exists(select 1 from jsonb_array_elements(chosen) x where jsonb_typeof(x)<>'string')) then raise exception 'Expected a list of text values'; end if;
  if dtype='boolean' and jsonb_typeof(chosen)<>'boolean' then raise exception 'Expected true or false'; end if;
  if dtype='date' then
   if (chosen#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Use an ISO date YYYY-MM-DD'; end if;
   perform (chosen#>>'{}')::date;
  end if;
  if dtype='integer' and (jsonb_typeof(chosen)<>'number' or (chosen#>>'{}')::numeric<>trunc((chosen#>>'{}')::numeric)) then raise exception 'Expected a whole number'; end if;
  if proposal.target_key='psur.intervalMonths' and (chosen#>>'{}')::int not in (6,12,36,60) then raise exception 'Supported intervals are 6, 12, 36 or 60 months'; end if;
  if proposal.target_key in ('psur.ibd','psur.lastDlp','psur.lastSubmittedOn') and (chosen#>>'{}')::date>current_date then raise exception 'Historic PSUR dates cannot be in the future'; end if;
  if target->>'scope'='PERIOD' and domain_name='draft' then
   p_period_start:=coalesce(p_period_start,proposal.period_start); p_period_end:=coalesce(p_period_end,proposal.period_end);
   if p_period_start is null or p_period_end is null or p_period_start>p_period_end then raise exception 'Confirm the reporting period for this evidence'; end if;
   if proposal.period_start is not null and (p_period_start<>proposal.period_start or p_period_end<>proposal.period_end) then
    raise exception 'Evidence from another reporting period cannot be applied to this period'; end if;
  end if;
  evidence:=jsonb_build_object('proposalId',proposal.id,'documentId',proposal.document_id,'documentVersionId',proposal.document_version_id,
    'extractionId',proposal.extraction_id,'sourceField',proposal.source_field,'sourceQuote',proposal.source_quote,'pageNumber',proposal.page_number,
    'sourceReference',proposal.source_reference,'reviewerId',auth.uid(),'approvedAt',now());
  if domain_name='catalog' then next_data:=jsonb_set(next_data,target_path,chosen,true);
  elsif domain_name='profile' then
   next_profile:=coalesce(profile_row.profile,(select coalesce(jsonb_object_agg(definition#>>'{path,0}',case when definition->>'valueType'='array' then '[]'::jsonb else '""'::jsonb end),'{}'::jsonb) from public.pv_document_field_targets where definition->>'domain'='profile'));
   next_profile:=jsonb_set(next_profile,target_path,chosen,true)||jsonb_build_object('productId',product.id);
   if next_profile->>'productType' not in ('PHARMACEUTICAL','MEDICAL_DEVICE') or next_profile->>'productType' is null then next_profile:=next_profile||'{"productType":"PHARMACEUTICAL"}'::jsonb; end if;
   profile_missing:=public.document_profile_missing(next_profile);
   next_profile:=next_profile||jsonb_build_object('missingInformation',to_jsonb(profile_missing));
   profile_id:=coalesce(profile_row.id,'psp-'||gen_random_uuid()::text); profile_version:=coalesce(profile_row.version,0)+1;
   if profile_row.id is null then
    insert into public.pv_product_search_profiles(id,organization_id,product_id,product_type,profile,version,created_by,missing_required_information)
      values(profile_id,org,product.id,next_profile->>'productType',next_profile,profile_version,actor,profile_missing);
   else update public.pv_product_search_profiles set profile=next_profile,version=profile_version,product_type=next_profile->>'productType',missing_required_information=profile_missing,updated_at=now() where id=profile_id; end if;
   insert into public.pv_product_profile_versions(id,organization_id,product_id,profile_version,snapshot,reason,created_by)
    values('pspv-'||gen_random_uuid()::text,org,product.id,profile_version,next_profile,coalesce(p_reason,'Approved document evidence'),actor);
   insert into public.pv_product_profile_field_audit(id,organization_id,product_id,profile_version,field_name,action,previous_value,new_value,actor)
    values('psfa-'||gen_random_uuid()::text,org,product.id,profile_version,target_path[1],'UPDATED',current_value,chosen,actor);
  elsif domain_name='psur' then
   next_data:=jsonb_set(next_data,'{psur}',coalesce(next_data->'psur','{}'::jsonb),true);
   if cardinality(target_path)>1 then next_data:=jsonb_set(next_data,'{psur,manualPeriod}',coalesce(next_data#>'{psur,manualPeriod}','{}'::jsonb),true); end if;
   next_data:=jsonb_set(next_data,array['psur']||target_path,chosen,true);
   if proposal.target_key like 'psur.manualPeriod.%' and nullif(next_data#>>'{psur,manualPeriod,rationale}','') is null then
    next_data:=jsonb_set(next_data,'{psur,manualPeriod,rationale}',to_jsonb(trim(p_reason)),true);
   end if;
   if next_data#>>'{psur,manualPeriod,startDate}' is not null and next_data#>>'{psur,manualPeriod,dlp}' is not null and
    (next_data#>>'{psur,manualPeriod,startDate}')::date >= (next_data#>>'{psur,manualPeriod,dlp}')::date then raise exception 'The reporting period end must follow its start'; end if;
  elsif domain_name='draft' then
   next_data:=jsonb_set(next_data,'{documentDraftInputs}',coalesce(next_data->'documentDraftInputs','{}'::jsonb),true);
   next_data:=jsonb_set(next_data,array['documentDraftInputs',target_path[1]],evidence||jsonb_build_object('value',chosen,'scope',target->>'scope','periodStart',p_period_start,'periodEnd',p_period_end),true);
  end if;
  next_data:=jsonb_set(next_data,'{documentFieldSources}',coalesce(next_data->'documentFieldSources','{}'::jsonb)||jsonb_build_object(proposal.target_key,evidence),true);
  update public.pv_products set data=next_data,updated_at=now() where id=product.id and organization_id=org;
  ready:=public.document_schedule_ready(next_data);
  if domain_name='psur' and ready then
   if nullif(next_data#>>'{psur,ibd}','') is null and nullif(next_data#>>'{psur,lastDlp}','') is null and
    (next_data#>>'{psur,manualPeriod,startDate}')::date - 1 <> ((next_data#>>'{psur,manualPeriod,dlp}')::date - make_interval(months=>(next_data#>>'{psur,intervalMonths}')::int))::date then
     raise exception 'The initial reporting period must match the selected interval';
   end if;
   perform public.sync_pv_psur_schedule(product.id);
  end if;
 end if;
 update public.pv_product_document_field_proposals set review_status=case when p_action='REJECTED' then 'REJECTED' else 'APPLIED' end,
  applied_value=chosen,reviewer_id=auth.uid(),reviewed_at=now(),reason=nullif(trim(p_reason),'') where id=proposal.id;
 audit_id:='ae-'||gen_random_uuid()::text;
 insert into public.pv_audit_events(id,organization_id,occurred_at,data) values(audit_id,org,now(),jsonb_build_object(
  'id',audit_id,'timestamp',now(),'user',actor,'role',role_name,'action',case when p_action='REJECTED' then 'DOCUMENT_FIELD_REJECTED' else 'DOCUMENT_FIELD_APPLIED' end,
  'entity','Product','entityId',product.id,'previousValue',current_value,'newValue',chosen,'reason',p_reason,'targetKey',proposal.target_key,
  'documentVersionId',proposal.document_version_id,'proposalId',proposal.id));
 return jsonb_build_object('status',case when p_action='REJECTED' then 'REJECTED' else 'APPLIED' end,'targetKey',proposal.target_key,'value',chosen,'scheduleReady',ready);
end;
$$;
