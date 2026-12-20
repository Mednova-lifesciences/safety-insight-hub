-- Preserve manually reported extra fields without accepting forged AI metadata or reviewer decisions.
create or replace function public.public_reporting_submit(p_slug text,p_detail jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  org uuid; cid text := 'MN-'||gen_random_uuid()::text;
  pid text; product_name text; reaction_name text; patient_id text;
  serious text; intake text; branch text;
  clean jsonb;
begin
  if p_detail is null or jsonb_typeof(p_detail)<>'object' or octet_length(p_detail::text)>65536
     or length(coalesce(p_slug,'')) not between 1 and 120 then
    raise exception 'Invalid report' using errcode='22023';
  end if;
  select id into org from public.organizations where slug=p_slug;
  if org is null then raise exception 'Invalid reporting link' using errcode='22023'; end if;
  -- Validate expected shape before extracting any values.
  if jsonb_typeof(p_detail->'reporter') is distinct from 'object'
     or jsonb_typeof(p_detail->'patient') is distinct from 'object'
     or jsonb_typeof(p_detail->'suspectProducts') is distinct from 'array'
     or jsonb_typeof(p_detail->'reactions') is distinct from 'array'
     or jsonb_array_length(p_detail->'suspectProducts') not between 1 and 20
     or jsonb_array_length(p_detail->'reactions') not between 1 and 20 then
    raise exception 'Invalid report fields' using errcode='22023';
  end if;
  pid := nullif(p_detail->>'productId','');
  product_name := nullif(btrim(p_detail->>'product'),'');
  reaction_name := nullif(btrim(p_detail->>'reaction'),'');
  patient_id := nullif(btrim(p_detail->'patient'->>'identifier'),'');
  if pid is not null then
    select data->>'name' into product_name from public.pv_products where id=pid and organization_id=org;
    if not found then raise exception 'Invalid product for reporting link' using errcode='22023'; end if;
  end if;
  if product_name is null or reaction_name is null or patient_id is null or
     nullif(btrim(p_detail->'reporter'->>'name'),'') is null then
    raise exception 'Required report details missing' using errcode='22023';
  end if;
  serious := case when p_detail->>'seriousness' in ('SERIOUS','NON_SERIOUS') then p_detail->>'seriousness' else 'UNASSESSED' end;
  intake := case when p_detail->>'intakeChannel'='BRANCH' then 'BRANCH' else 'REPORTING_LINK' end;
  branch := left(p_detail->>'branch',120);
  -- Explicit top-level allowlist; never trust client workflow, dates, IDs,
  -- flags, assignments, coding, approvals or extracted evidence.
  clean := (select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) from jsonb_each(p_detail) e(k,v)
            where k in ('narrative','reportedSeriousnessCriteria','outcome'));
  clean := clean || jsonb_build_object(
    'reporter', (select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) from jsonb_each(p_detail->'reporter') e(k,v) where k in ('name','qualification','country','contact','consentToContact') and jsonb_typeof(v) in ('string','boolean')),
    'patient', (select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) from jsonb_each(p_detail->'patient') e(k,v) where k in ('identifier','age','sex','weightKg','medicalHistory') and jsonb_typeof(v)='string'),
    'suspectProducts', (select jsonb_agg(jsonb_build_object('reportedName',case when ord=1 then product_name else obj->>'reportedName' end,'dose',obj->>'dose','route',obj->>'route','indication',obj->>'indication','therapyStart',obj->>'therapyStart','action',obj->>'action','batchNumber',obj->>'batchNumber','expiryDate',obj->>'expiryDate') order by ord) from jsonb_array_elements(p_detail->'suspectProducts') with ordinality x(obj,ord)),
    'reactions', (select jsonb_agg(jsonb_build_object('reportedTerm',case when ord=1 then reaction_name else obj->>'reportedTerm' end,'onsetDate',obj->>'onsetDate','outcome',obj->>'outcome','codedTerm',null) order by ord) from jsonb_array_elements(p_detail->'reactions') with ordinality x(obj,ord)),
    'concomitantMedicines', case when jsonb_typeof(p_detail->'concomitantMedicines')='array' then (select coalesce(jsonb_agg(jsonb_build_object('name',obj->>'name','dose',obj->>'dose','indication',obj->>'indication')),'[]'::jsonb) from jsonb_array_elements(p_detail->'concomitantMedicines') x(obj)) else '[]'::jsonb end);
  clean := clean || jsonb_build_object(
    'id',cid,'patientIdentifier',patient_id,'product',product_name,'reaction',reaction_name,
    'seriousness',serious,'workflowStep','INTAKE','assignedTo','Field Associate',
    'receivedDate',current_date::text,'dueDate',(current_date+case when serious='SERIOUS' then 7 else 14 end)::text,
    'priority',case when serious='SERIOUS' then 'HIGH' else 'MEDIUM' end,
    'flags',case when serious='SERIOUS' then '["EXPEDITED"]'::jsonb else '[]'::jsonb end,
    'source','MANUAL','intakeChannel',intake,'followUpRequests','[]'::jsonb,
    'dynamicFields',case when jsonb_typeof(p_detail->'dynamicFields')='array' then
      (select coalesce(jsonb_agg(jsonb_build_object('id','dyn-'||gen_random_uuid()::text,'label',left(obj->>'label',120),'value',left(obj->>'value',2000),'originalLabel',left(obj->>'label',120),'source','user_added','status','detected','createdAt',now(),'updatedAt',now())),'[]'::jsonb)
       from (select value obj from jsonb_array_elements(p_detail->'dynamicFields') where jsonb_typeof(value)='object' and nullif(btrim(value->>'label'),'') is not null limit 20) fields)
      else '[]'::jsonb end,'workflowState','{"INTAKE":"CURRENT","TRIAGE":"PENDING","CODING":"PENDING","REVIEW":"PENDING","QC":"PENDING","REGULATORY_READY":"PENDING","CLOSED":"PENDING"}'::jsonb);
  if pid is not null then clean:=clean||jsonb_build_object('productId',pid);
  else clean:=clean||jsonb_build_object('unlistedProduct',true,'reportedHolder',left(p_detail->>'reportedHolder',120)); end if;
  if intake='BRANCH' and branch is not null then clean:=clean||jsonb_build_object('branch',branch); end if;
  insert into public.pv_cases(id,organization_id,data) values(cid,org,clean);
  -- Existing anonymous INSERT trigger writes the audit event. For signed-in
  -- public reporters add the same server-attributed event here.
  if auth.uid() is not null then
    insert into public.pv_audit_events(id,organization_id,occurred_at,data)
    values('ae-'||gen_random_uuid()::text,org,now(),jsonb_build_object('timestamp',now(),'user','Public reporter','role','FIELD_ASSOCIATE','action','CASE_CREATED','entity','Case','entityId',cid,'reason','Public reporting link'));
  end if;
  return cid;
end $$;
