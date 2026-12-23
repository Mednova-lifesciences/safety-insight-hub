create or replace function public.pv_decide_coding(p_case text, p_id text, p_status text, p_reason text)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c jsonb; s jsonb; field text; label text; idx integer; matches integer;
  actor text := auth.uid()::text; actor_role text;
  history_id text := gen_random_uuid()::text; audit_id text := gen_random_uuid()::text;
  stamp timestamptz := now(); coded jsonb;
begin
  if actor is null or p_status is null or p_status not in ('ACCEPTED','REJECTED') then raise exception 'Invalid coding decision'; end if;
  select role into strict actor_role from public.profiles where id = auth.uid();
  select data into strict c from pv_cases where id=p_case and organization_id=current_org_id() for update;
  select data into strict s from pv_coding_suggestions where id=p_case||':'||p_id and case_id=p_case for update;
  if s->>'status'=p_status then return s; end if;
  if s->>'status' is distinct from 'PENDING' then raise exception 'This suggestion was already decided'; end if;
  if p_status='ACCEPTED' then
    if s->>'matchType'='AI_SUGGESTED' or coalesce(trim(s->>'code'),'') in ('','AI-SUGGESTED')
      or coalesce(trim(s->>'dictionaryVersion'),'')='' or s->>'dictionaryVersion' ~* '^(AI-SUGGESTED|DEMO-)' then
      raise exception 'Select a verified dictionary term first';
    end if;
    if s->>'kind'='REACTION' then field:='reactions'; label:='reportedTerm';
    elsif s->>'kind'='DRUG' then field:='suspectProducts'; label:='reportedName';
    else raise exception 'Unknown coding target'; end if;
    if field='suspectProducts' and jsonb_array_length(c->field)>1 and s->>'sourceScoped' is distinct from 'true' then
      raise exception 'Choose a dictionary term again for this older product suggestion';
    end if;
    select count(*), min(ord)-1 into matches,idx from jsonb_array_elements(c->field) with ordinality as items(item,ord)
      where trim(s->>'sourceText')<>'' and lower(trim(item->>label))=lower(trim(s->>'sourceText'));
    if matches<>1 then raise exception 'The reported term is missing or ambiguous'; end if;
    coded := jsonb_build_object('term',s->>'term','code',s->>'code','dictionary',s->>'dictionary',
      'dictionaryVersion',s->>'dictionaryVersion','acceptedBy',actor,'acceptedAt',stamp);
    update pv_cases set data=jsonb_set(c,array[field,idx::text,'codedTerm'],coded), updated_at=stamp where id=p_case;
    if not found then raise exception 'Case update denied'; end if;
  end if;
  s:=s||jsonb_build_object('status',p_status);
  update pv_coding_suggestions set data=s where id=p_case||':'||p_id and case_id=p_case;
  if not found then raise exception 'Decision update denied'; end if;
  insert into pv_coding_history(id,case_id,data) values(history_id,p_case,jsonb_build_object('id',history_id,'at',stamp,'user',actor,
    'action',initcap(lower(p_status))||' coding suggestion','detail',concat_ws(' ',s->>'sourceText',s->>'dictionary',s->>'code',s->>'term',p_reason)));
  insert into pv_audit_events(id,occurred_at,data) values(audit_id,stamp,jsonb_build_object('id',audit_id,'timestamp',stamp,
    'user',actor,'role',actor_role,'action','CODING_'||p_status,'entity','Case','entityId',p_case,'newValue',concat_ws(' ',s->>'dictionary',s->>'code',s->>'term'),'reason',p_reason,'suggestionId',p_id));
  return s;
end $$;
revoke all on function public.pv_decide_coding(text,text,text,text) from public;
grant execute on function public.pv_decide_coding(text,text,text,text) to authenticated;
