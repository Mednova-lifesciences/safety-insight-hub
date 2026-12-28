-- The case workflow rules used to exist only in the browser. Any signed-in
-- member of the organization could move a case to any step, close it without
-- the manager's password, or finish it with uncoded reactions, by writing to
-- pv_cases directly. These rules now hold for every authenticated writer.
-- Service-role jobs and anonymous intake (no auth.uid()) are unchanged.

-- Every reported reaction carries an accepted dictionary code.
create function public.case_reactions_coded(p_data jsonb) returns boolean
language sql immutable set search_path='' as $$
  select case when jsonb_typeof(p_data->'reactions')='array' and jsonb_array_length(p_data->'reactions')>0
    then not exists(
      select 1 from jsonb_array_elements(p_data->'reactions') r
      where coalesce(btrim(r#>>'{codedTerm,code}'),'') in ('','AI-SUGGESTED'))
    else false end
$$;
revoke all on function public.case_reactions_coded(jsonb) from public,anon,authenticated;

-- Every suspect drug and reaction pair carries a WHO-UMC causality judgement.
-- Matched on the reported names, so changed wording needs a new judgement.
create function public.case_causality_assessed(p_data jsonb) returns boolean
language sql immutable set search_path='' as $$
  select case when jsonb_typeof(p_data->'suspectProducts')='array' and jsonb_array_length(p_data->'suspectProducts')>0
      and jsonb_typeof(p_data->'reactions')='array' and jsonb_array_length(p_data->'reactions')>0
    then not exists(
      select 1 from jsonb_array_elements(p_data->'suspectProducts') p, jsonb_array_elements(p_data->'reactions') r
      where not exists(
        select 1 from jsonb_array_elements(case when jsonb_typeof(p_data->'causality')='array'
          then p_data->'causality' else '[]'::jsonb end) a
        where a->>'product'=coalesce(p->>'reportedName','') and a->>'reaction'=coalesce(r->>'reportedTerm','')))
    else false end
$$;
revoke all on function public.case_causality_assessed(jsonb) from public,anon,authenticated;

create function public.guard_case_workflow() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  steps constant text[]:=array['INTAKE','TRIAGE','CODING','REVIEW','QC','REGULATORY_READY','CLOSED'];
  old_step text; new_step text; o integer; n integer; furthest integer;
begin
  -- Every write moves the version on, so a stale save can always be detected.
  if tg_op='UPDATE' then new.updated_at:=clock_timestamp(); end if;
  new_step:=coalesce(new.data->>'workflowStep','INTAKE');
  -- A case at Intake has no causality judgement yet, whoever wrote it; a
  -- corrected case is judged again.
  if new_step='INTAKE' then new.data:=new.data-'causality'; end if;
  if auth.uid() is null then return new; end if;
  -- The closing and assessing flags below are matched on the case id.
  if coalesce(btrim(new.id),'')='' then
    raise exception 'A case needs an id.' using errcode='23514'; end if;
  if tg_op='UPDATE' and new.id is distinct from old.id then
    raise exception 'A case id cannot be changed.' using errcode='42501'; end if;

  if tg_op='INSERT' then
    if new_step<>'INTAKE' then
      raise exception 'A new case must start at Intake.' using errcode='23514'; end if;
    return new;
  end if;

  old_step:=coalesce(old.data->>'workflowStep','INTAKE');
  -- Set only by pv_assess_causality, for this transaction and this case.
  if new_step<>'INTAKE' and new.data->'causality' is distinct from old.data->'causality'
      and nullif(current_setting('pv.assessing_case',true),'') is distinct from old.id then
    raise exception 'Causality is recorded through the assessment form.' using errcode='42501'; end if;
  if new_step=old_step then return new; end if;
  o:=array_position(steps,old_step); n:=array_position(steps,new_step);
  if o is null or n is null then
    raise exception 'Unknown workflow step.' using errcode='23514'; end if;

  -- Correct-and-resubmit sends a case back to Intake until review is done.
  if new_step='INTAKE' then
    if o>=array_position(steps,'QC') then
      raise exception 'This case is past Review and can no longer be resubmitted.' using errcode='23514'; end if;
    return new;
  end if;
  if n<>o+1 then
    raise exception 'A case moves one workflow step at a time.' using errcode='23514'; end if;

  select case role when 'FIELD_ASSOCIATE' then array_position(steps,'CODING')
      when 'PV_COORDINATOR' then array_position(steps,'REGULATORY_READY')
      when 'PV_MANAGER' then array_position(steps,'CLOSED') end
    into furthest from public.profiles where id=auth.uid();
  if n>coalesce(furthest,0) then
    raise exception 'Your role cannot move a case to this step.' using errcode='42501'; end if;
  if n>array_position(steps,'CODING') and not public.case_reactions_coded(new.data) then
    raise exception 'Code every reaction before moving this case past Coding.' using errcode='23514'; end if;
  if n>array_position(steps,'REVIEW') and not public.case_causality_assessed(new.data) then
    raise exception 'Assess causality for every suspect drug and reaction before moving this case past Review.' using errcode='23514'; end if;
  -- Set only by pv_close_case, for this transaction and this case.
  if new_step='CLOSED' and nullif(current_setting('pv.closing_case',true),'') is distinct from old.id then
    raise exception 'Closing a case requires the manager''s password.' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function public.guard_case_workflow() from public,anon,authenticated;
create trigger zz_guard_case_workflow before insert or update on public.pv_cases
for each row execute function public.guard_case_workflow();

-- Records one WHO-UMC causality judgement, with the assessor taken from the
-- session and the audit event written in the same transaction. Open until
-- closure, so cases already past Review can still be assessed.
create function public.pv_assess_causality(
  p_case text,p_product text,p_reaction text,p_category text,p_rationale text,p_version timestamptz
) returns void language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles%rowtype; c public.pv_cases%rowtype; previous text; others jsonb;
  audit_id text:='ae-'||gen_random_uuid()::text;
begin
  select * into actor from public.profiles where id=auth.uid();
  if not found or actor.role not in ('PV_COORDINATOR','PV_MANAGER') then
    raise exception 'Only a PV Coordinator or PV Manager can assess causality.' using errcode='42501'; end if;
  if p_category is null or p_category not in ('CERTAIN','PROBABLE','POSSIBLE','UNLIKELY','CONDITIONAL','UNASSESSABLE') then
    raise exception 'Choose a WHO-UMC causality category.' using errcode='22023'; end if;
  if length(coalesce(btrim(p_rationale),''))<10 then
    raise exception 'Record the reason for this causality category.' using errcode='22023'; end if;

  select * into c from public.pv_cases where id=p_case and organization_id=actor.organization_id for update;
  if not found then raise exception 'Case not found.' using errcode='P0002'; end if;
  if c.updated_at is distinct from p_version then
    raise exception 'Someone else changed this case while you had it open. Nothing was saved. Reload the page and make your change again.' using errcode='40001'; end if;
  if coalesce(c.data->>'workflowStep','INTAKE') not in ('REVIEW','QC','REGULATORY_READY') then
    raise exception 'Causality is assessed from Review until the case is closed.' using errcode='23514'; end if;
  if not exists(select 1 from jsonb_array_elements(c.data->'suspectProducts') p, jsonb_array_elements(c.data->'reactions') r
      where coalesce(p->>'reportedName','')=p_product and coalesce(r->>'reportedTerm','')=p_reaction) then
    raise exception 'This case does not report that drug and reaction.' using errcode='22023'; end if;

  select coalesce(jsonb_agg(a) filter (where not (a->>'product'=p_product and a->>'reaction'=p_reaction)),'[]'::jsonb),
      max(a->>'category') filter (where a->>'product'=p_product and a->>'reaction'=p_reaction)
    into others,previous
    from jsonb_array_elements(case when jsonb_typeof(c.data->'causality')='array'
      then c.data->'causality' else '[]'::jsonb end) a;
  perform set_config('pv.assessing_case',c.id,true);
  update public.pv_cases set data=c.data||jsonb_build_object('causality',others||jsonb_build_array(
    jsonb_build_object('product',p_product,'reaction',p_reaction,'category',p_category,'rationale',btrim(p_rationale),
      'assessedBy',actor.full_name,'assessedById',actor.id,'assessedAt',now()))) where id=c.id;
  perform set_config('pv.assessing_case','',true);
  insert into public.pv_audit_events(id,organization_id,occurred_at,data) values(audit_id,c.organization_id,now(),
    jsonb_build_object('id',audit_id,'timestamp',now(),'user',actor.full_name,'role',actor.role,'actorId',actor.id,
      'action','CAUSALITY_ASSESSED','entity','Case','entityId',c.id,'previousValue',previous,
      'newValue',p_category||' (WHO-UMC): '||p_product||' / '||p_reaction,'reason',btrim(p_rationale),
      'provenance','DATABASE_VERIFIED'));
end $$;
revoke all on function public.pv_assess_causality(text,text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.pv_assess_causality(text,text,text,text,text,timestamptz) to authenticated;

-- Failed password checks, so a borrowed session cannot be used to guess.
create table public.pv_closure_password_failures (
  user_id uuid not null,
  failed_at timestamptz not null default now()
);
create index pv_closure_password_failures_user on public.pv_closure_password_failures(user_id,failed_at);
alter table public.pv_closure_password_failures enable row level security;
revoke all on public.pv_closure_password_failures from public,anon,authenticated;

-- Closes a case after checking the caller's own password in the database.
-- Returns {"status": CLOSED | INCORRECT_PASSWORD | TOO_MANY_ATTEMPTS}. A wrong
-- password is a result and not an exception, so the failure row is kept.
create function public.pv_close_case(p_case text,p_reason text,p_password text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles%rowtype; c public.pv_cases%rowtype; hash text;
  audit_id text:='ae-'||gen_random_uuid()::text;
begin
  select * into actor from public.profiles where id=auth.uid();
  if not found or actor.role<>'PV_MANAGER' then
    raise exception 'Only a PV Manager can close a case.' using errcode='42501'; end if;
  if coalesce(btrim(p_reason),'')='' then
    raise exception 'Record why this case is being closed.' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended('pv_close_case:'||actor.id::text,0));
  if (select count(*) from public.pv_closure_password_failures
      where user_id=actor.id and failed_at>now()-interval '15 minutes')>=5 then
    return jsonb_build_object('status','TOO_MANY_ATTEMPTS'); end if;
  select encrypted_password into hash from auth.users where id=actor.id;
  if coalesce(hash,'')='' or coalesce(p_password,'')='' or extensions.crypt(p_password,hash)<>hash then
    insert into public.pv_closure_password_failures(user_id) values(actor.id);
    return jsonb_build_object('status','INCORRECT_PASSWORD'); end if;
  delete from public.pv_closure_password_failures where user_id=actor.id;

  select * into c from public.pv_cases where id=p_case and organization_id=actor.organization_id for update;
  if not found then raise exception 'Case not found.' using errcode='P0002'; end if;
  perform set_config('pv.closing_case',c.id,true);
  update public.pv_cases set data=c.data||jsonb_build_object('workflowStep','CLOSED','workflowState',
    jsonb_build_object('INTAKE','COMPLETED','TRIAGE','COMPLETED','CODING','COMPLETED','REVIEW','COMPLETED',
      'QC','COMPLETED','REGULATORY_READY','COMPLETED','CLOSED','CURRENT')) where id=c.id;
  perform set_config('pv.closing_case','',true);
  insert into public.pv_audit_events(id,organization_id,occurred_at,data) values(audit_id,c.organization_id,now(),
    jsonb_build_object('id',audit_id,'timestamp',now(),'user',actor.full_name,'role',actor.role,'actorId',actor.id,
      'action','WORKFLOW_ADVANCED','entity','Case','entityId',c.id,'previousValue',c.data->>'workflowStep',
      'newValue','CLOSED','reason',btrim(p_reason),'provenance','DATABASE_VERIFIED'));
  return jsonb_build_object('status','CLOSED');
end $$;
revoke all on function public.pv_close_case(text,text,text) from public,anon,authenticated;
grant execute on function public.pv_close_case(text,text,text) to authenticated;
