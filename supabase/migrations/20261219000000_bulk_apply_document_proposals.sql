-- All selected document decisions are approved atomically; no last-source-wins behavior.
create function public.apply_product_document_proposals(p_items jsonb, p_reason text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 org uuid; user_role text; item jsonb; related_id text; proposal public.pv_product_document_field_proposals;
 related public.pv_product_document_field_proposals; target jsonb; result jsonb; results jsonb:='[]';
 product_id text; targets text[]:='{}'; applied int:=0; already_applied int:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 org:=public.current_org_id();
 select role into user_role from public.profiles where id=auth.uid() and organization_id=org;
 if user_role is distinct from 'PV_MANAGER' then raise exception 'Only a PV Manager can apply document evidence'; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)=0 or jsonb_array_length(p_items)>200 then
  raise exception 'Choose one or more document fields for bulk approval'; end if;
 -- Lock source proposals in one stable order before acquiring product locks.
 perform 1 from public.pv_product_document_field_proposals p where p.organization_id=org and p.id in (
  select value->>'proposal_id' from jsonb_array_elements(p_items)
  union select eq_item.value from jsonb_array_elements(p_items) batch_item(value) cross join lateral jsonb_array_elements_text(coalesce(batch_item.value->'equivalent_proposal_ids','[]')) eq_item(value)
 ) order by p.id for update;
 for item in select value from jsonb_array_elements(p_items) loop
  select * into proposal from public.pv_product_document_field_proposals where id=item->>'proposal_id' and organization_id=org for update;
  if not found then raise exception 'A document proposal is no longer available in this organization'; end if;
  if product_id is null then product_id:=proposal.product_id; end if;
  if product_id<>proposal.product_id then raise exception 'Approve one product at a time'; end if;
  if proposal.target_key=any(targets) then raise exception 'Choose one source value per destination field'; end if;
  targets:=array_append(targets,proposal.target_key);
  select definition into target from public.pv_document_field_targets where key=proposal.target_key;
  result:=public.apply_product_document_proposal(proposal.id,'APPROVED',item->'expected_current_value',null,p_reason,
   nullif(item->>'period_start','')::date,nullif(item->>'period_end','')::date);
  if result->>'status'='APPLIED' then applied:=applied+1; else already_applied:=already_applied+1; end if;
  results:=results||jsonb_build_array(result);
  for related_id in select value from jsonb_array_elements_text(coalesce(item->'equivalent_proposal_ids','[]')) loop
   if related_id=proposal.id then raise exception 'Duplicate source decision'; end if;
   select * into related from public.pv_product_document_field_proposals where id=related_id and organization_id=org for update;
   if not found or related.product_id<>product_id or related.target_key<>proposal.target_key or related.proposed_value is distinct from proposal.proposed_value then
    raise exception 'A conflicting source cannot be approved as an equivalent decision'; end if;
   if target->>'scope'='PERIOD' and (related.period_start is distinct from proposal.period_start or related.period_end is distinct from proposal.period_end) then
    raise exception 'Evidence from different reporting periods requires separate review'; end if;
   result:=public.apply_product_document_proposal(related.id,'APPROVED',proposal.proposed_value,null,p_reason,
    nullif(item->>'period_start','')::date,nullif(item->>'period_end','')::date);
   if result->>'status'='APPLIED' then applied:=applied+1; else already_applied:=already_applied+1; end if;
  end loop;
 end loop;
 return jsonb_build_object('status','APPLIED','fields',cardinality(targets),'appliedDecisions',applied,'alreadyApplied',already_applied,'results',results);
end;
$$;
revoke all on function public.apply_product_document_proposals(jsonb,text) from public,anon;
grant execute on function public.apply_product_document_proposals(jsonb,text) to authenticated;
