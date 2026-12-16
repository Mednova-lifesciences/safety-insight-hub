-- Staff-side QC register. Source references are entered explicitly: this is
-- not an automatic claim that every report/export has been registered.
create table public.pv_qc_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('REPORT','JOURNAL')),
  reference text not null check (length(trim(reference)) between 1 and 300),
  title text not null check (length(trim(title)) between 1 and 500),
  reviewer_id uuid not null references public.profiles(id),
  processed_on date not null check (processed_on <= current_date),
  threshold integer not null default 10 check (threshold in (2,5,10,20)),
  created_at timestamptz not null default now(),
  unique(organization_id, kind, reference)
);
create table public.pv_qc_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  entry_id uuid not null unique references public.pv_qc_entries(id),
  trigger_reason text not null,
  created_at timestamptz not null default now()
);
create table public.pv_qc_reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  task_id uuid not null unique references public.pv_qc_tasks(id),
  reviewer_id uuid not null references public.profiles(id),
  outcome text not null check (outcome in ('PASS','CORRECTIONS_REQUIRED')),
  checks jsonb not null,
  findings text not null check (length(trim(findings)) between 1 and 10000),
  created_at timestamptz not null default now()
);
create index pv_qc_entries_org on public.pv_qc_entries(organization_id, reviewer_id, processed_on);
create index pv_qc_tasks_org on public.pv_qc_tasks(organization_id);
create index pv_qc_reviews_org on public.pv_qc_reviews(organization_id);

alter table public.pv_qc_entries enable row level security;
alter table public.pv_qc_tasks enable row level security;
alter table public.pv_qc_reviews enable row level security;
revoke all on public.pv_qc_entries, public.pv_qc_tasks, public.pv_qc_reviews from anon, authenticated;
grant select on public.pv_qc_entries, public.pv_qc_tasks, public.pv_qc_reviews to authenticated;
create policy qc_entries_read on public.pv_qc_entries for select to authenticated using (
  organization_id = public.current_org_id() and
  (select role from public.profiles where id=auth.uid()) in ('FIELD_ASSOCIATE','PV_COORDINATOR','PV_MANAGER'));
create policy qc_tasks_read on public.pv_qc_tasks for select to authenticated using (
  organization_id = public.current_org_id() and
  (select role from public.profiles where id=auth.uid()) in ('FIELD_ASSOCIATE','PV_COORDINATOR','PV_MANAGER'));
create policy qc_reviews_read on public.pv_qc_reviews for select to authenticated using (
  organization_id = public.current_org_id() and
  (select role from public.profiles where id=auth.uid()) in ('FIELD_ASSOCIATE','PV_COORDINATOR','PV_MANAGER'));

-- All mutations and their audit entries are atomic, and enforce staff roles.
create function public.pv_qc_action(p_action text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := public.current_org_id(); actor_role text; actor_name text;
  target uuid; entry public.pv_qc_entries; task public.pv_qc_tasks;
  reviewer uuid; n integer; total integer; sampled integer; cutoff timestamptz;
  first_on date; last_on date; risk integer; pending boolean; why text;
  result jsonb; event_id text := gen_random_uuid()::text;
begin
  select role, full_name into actor_role, actor_name from public.profiles where id=auth.uid();
  if org is null or actor_role is null or actor_role not in ('FIELD_ASSOCIATE','PV_COORDINATOR','PV_MANAGER') then
    raise exception 'Staff access required';
  end if;
  -- Serializes registration/sampling/review per organisation, avoiding duplicate
  -- tasks and race-dependent 10%% coverage calculations.
  perform pg_advisory_xact_lock(hashtextextended(org::text, 1401));
  if p_action = 'REGISTER' then
    reviewer := (p_input->>'reviewer_id')::uuid;
    if not exists(select 1 from public.profiles where id=reviewer and organization_id=org
      and role in ('FIELD_ASSOCIATE','PV_COORDINATOR','PV_MANAGER')) then raise exception 'Choose a staff reviewer in your organisation'; end if;
    if actor_role='FIELD_ASSOCIATE' and (reviewer<>auth.uid() or p_input->>'kind' is distinct from 'JOURNAL') then
      raise exception 'Field associates can register only their own journal work';
    end if;
    if actor_role='FIELD_ASSOCIATE' then
      select threshold into risk from public.pv_qc_entries where organization_id=org and kind='JOURNAL' and reviewer_id=reviewer
        order by created_at desc,id desc limit 1;
      risk := coalesce(risk,10);
    else risk := coalesce((p_input->>'threshold')::integer,10); end if;
    insert into public.pv_qc_entries(organization_id,kind,reference,title,reviewer_id,processed_on,threshold)
      values(org,p_input->>'kind',trim(p_input->>'reference'),trim(p_input->>'title'),reviewer,
        (p_input->>'processed_on')::date,risk) returning id into target;
  elsif p_action = 'SAMPLE_REPORTS' then
    if actor_role not in ('PV_COORDINATOR','PV_MANAGER') then raise exception 'Coordinator access required'; end if;
    select count(*) into total from public.pv_qc_entries where organization_id=org and kind='REPORT';
    select count(*) into sampled from public.pv_qc_tasks t join public.pv_qc_entries e on e.id=t.entry_id where t.organization_id=org and e.kind='REPORT';
    n := greatest(0,ceil(total::numeric / 10)::integer - sampled);
    insert into public.pv_qc_tasks(organization_id,entry_id,trigger_reason)
      select org,e.id,'Routine: at least 10% of registered client reports' from public.pv_qc_entries e
      where e.organization_id=org and e.kind='REPORT' and not exists(select 1 from public.pv_qc_tasks t where t.entry_id=e.id)
      order by random() limit n;
    result := jsonb_build_object('selected',n);
  elsif p_action = 'SAMPLE_JOURNAL' then
    if actor_role not in ('PV_COORDINATOR','PV_MANAGER') then raise exception 'Coordinator access required'; end if;
    reviewer := (p_input->>'reviewer_id')::uuid;
    select max(r.created_at) into cutoff from public.pv_qc_reviews r
      join public.pv_qc_tasks t on t.id=r.task_id join public.pv_qc_entries e on e.id=t.entry_id
      where e.organization_id=org and e.kind='JOURNAL' and e.reviewer_id=reviewer;
    select count(*),min(processed_on),max(processed_on) into n,first_on,last_on from public.pv_qc_entries
      where organization_id=org and kind='JOURNAL' and reviewer_id=reviewer and (cutoff is null or created_at>cutoff);
    select threshold into risk from public.pv_qc_entries where organization_id=org and kind='JOURNAL' and reviewer_id=reviewer
      order by created_at desc,id desc limit 1;
    select exists(select 1 from public.pv_qc_tasks t join public.pv_qc_entries e on e.id=t.entry_id
      where e.organization_id=org and e.kind='JOURNAL' and e.reviewer_id=reviewer
      and not exists(select 1 from public.pv_qc_reviews r where r.task_id=t.id)) into pending;
    if n=0 or pending or not (n>=risk or now()>=coalesce(cutoff,first_on::timestamptz)+interval '3 months') then
      raise exception 'No journal QC is due, or a re-read is already pending'; end if;
    why := case when n>=risk then 'Periodic: reviewer workload threshold ('||risk||')' else 'Periodic: three months without QC' end;
    insert into public.pv_qc_tasks(organization_id,entry_id,trigger_reason)
      select org,e.id,why from public.pv_qc_entries e where e.organization_id=org and e.kind='JOURNAL' and e.reviewer_id=reviewer
      and (cutoff is null or e.created_at>cutoff) and not exists(select 1 from public.pv_qc_tasks t where t.entry_id=e.id)
      order by random() limit 1 returning id into target;
    if target is null then raise exception 'No eligible journal issue'; end if;
  elsif p_action = 'REVIEW' then
    if actor_role not in ('PV_COORDINATOR','PV_MANAGER') then raise exception 'Coordinator access required'; end if;
    select * into strict task from public.pv_qc_tasks where id=(p_input->>'task_id')::uuid and organization_id=org;
    select * into strict entry from public.pv_qc_entries where id=task.entry_id and organization_id=org;
    if entry.reviewer_id=auth.uid() then raise exception 'A different reviewer must perform QC'; end if;
    if (p_input->'checks') @> '{"classification":true,"keywords":true,"pv_terms":true}'::jsonb is not true
      or (entry.kind='REPORT' and (p_input->'checks'->>'comments') is distinct from 'true')
      or (entry.kind='JOURNAL' and (p_input->'checks'->>'all_articles') is distinct from 'true') then
      raise exception 'Complete every required QC check'; end if;
    insert into public.pv_qc_reviews(organization_id,task_id,reviewer_id,outcome,checks,findings)
      values(org,task.id,auth.uid(),p_input->>'outcome',p_input->'checks',trim(p_input->>'findings')) returning id into target;
  else raise exception 'Unknown QC action'; end if;
  result := coalesce(result,jsonb_build_object('id',target));
  insert into public.pv_audit_events(id,organization_id,occurred_at,data) values(event_id,org,now(),jsonb_build_object(
    'id',event_id,'timestamp',now(),'user',coalesce(actor_name,auth.uid()::text),'role',actor_role,
    'action','QC_'||p_action,'entity','QualityControl','entityId',coalesce(target::text,org::text),
    'newValue',result::text,'reason',coalesce(p_input->>'findings','Staff QC workflow')));
  return result;
end $$;
revoke all on function public.pv_qc_action(text,jsonb) from public, anon;
grant execute on function public.pv_qc_action(text,jsonb) to authenticated;
