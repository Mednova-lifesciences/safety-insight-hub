-- Ordinary signal review and the separate assessor line-list workflow.
create policy signal_author_insert on public.pv_signals as restrictive for insert to authenticated
with check (
  (data->>'source'='LINE_LIST' and public.current_staff_role() in ('REVIEW_OFFICER','EVALUATOR','PEER_REVIEWER'))
  or (coalesce(data->>'source','')<>'LINE_LIST' and public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'))
);
create policy signal_author_update on public.pv_signals as restrictive for update to authenticated
using (
  (data->>'source'='LINE_LIST' and public.current_staff_role() in ('REVIEW_OFFICER','EVALUATOR','PEER_REVIEWER'))
  or (coalesce(data->>'source','')<>'LINE_LIST' and public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'))
)
with check (
  (data->>'source'='LINE_LIST' and public.current_staff_role() in ('REVIEW_OFFICER','EVALUATOR','PEER_REVIEWER'))
  or (coalesce(data->>'source','')<>'LINE_LIST' and public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'))
);
revoke delete on public.pv_signals from authenticated;

create or replace function public.guard_signal_review() returns trigger
language plpgsql security invoker set search_path='' as $$
declare r text; actor text; pid text; decision_changed boolean;
begin
  if current_user <> 'authenticated' then return new; end if;
  r:=public.current_staff_role();
  select full_name into actor from public.profiles where id=auth.uid();
  pid:=nullif(new.data->>'productId','');
  if pid is not null and not exists(select 1 from public.pv_products p where p.id=pid and p.organization_id=new.organization_id) then
    raise exception 'Signal product must belong to this organization' using errcode='23503';
  end if;
  if tg_op='UPDATE' and coalesce(old.data->>'source','')<>coalesce(new.data->>'source','') then
    raise exception 'Signal source is immutable' using errcode='42501';
  end if;
  if coalesce(new.data->>'source','')='LINE_LIST' then
    if r not in ('REVIEW_OFFICER','EVALUATOR','PEER_REVIEWER') then raise exception 'Assessor permission required' using errcode='42501'; end if;
    if coalesce(new.data->>'status','') not in ('CONFIRMED','REFUTED','MONITOR') or length(btrim(coalesce(new.data->>'rationale','')))<10 then raise exception 'Valid assessment rationale required' using errcode='22023'; end if;
    new.data:=new.data||jsonb_build_object('reviewer',actor,'decidedAt',now(),'reviewerId',auth.uid());
    return new;
  end if;
  if coalesce(new.data->>'status','') not in ('POTENTIAL','UNDER_REVIEW','MONITOR','CONFIRMED','REFUTED') then raise exception 'Invalid signal status' using errcode='22023'; end if;
  if tg_op='INSERT' then
    if new.data->>'status'<>'POTENTIAL' or new.data->>'closedAt' is not null then
      raise exception 'New signals must start as potential' using errcode='42501';
    end if;
    new.data:=new.data-'reviewer'-'reviewerId'-'decidedAt'-'closedAt'-'closedBy'-'closureRationale';
    return new;
  end if;
  decision_changed:=new.data->>'status' is distinct from old.data->>'status';
  if r<>'PV_MANAGER' and (
    (decision_changed and new.data->>'status' in ('CONFIRMED','REFUTED')) or
    (old.data->>'status' in ('CONFIRMED','REFUTED') and (decision_changed or new.data->>'rationale' is distinct from old.data->>'rationale' or new.data->>'reviewer' is distinct from old.data->>'reviewer' or new.data->>'decidedAt' is distinct from old.data->>'decidedAt')) or
    new.data->>'closedAt' is distinct from old.data->>'closedAt' or
    new.data->>'closedBy' is distinct from old.data->>'closedBy' or
    new.data->>'closureRationale' is distinct from old.data->>'closureRationale'
  ) then raise exception 'Manager permission required for signal decision or closure' using errcode='42501'; end if;
  if decision_changed then
    if old.data->>'status' in ('CONFIRMED','REFUTED') then raise exception 'Final signal decision requires a controlled amendment' using errcode='42501';end if;
    if new.data->>'status' in ('CONFIRMED','REFUTED','MONITOR') and length(btrim(coalesce(new.data->>'rationale','')))<10 then raise exception 'Decision rationale required' using errcode='22023'; end if;
    new.data:=new.data||jsonb_build_object('reviewer',actor,'reviewerId',auth.uid());
    if new.data->>'status' in ('CONFIRMED','REFUTED','MONITOR') then new.data:=new.data||jsonb_build_object('decidedAt',now()); end if;
  elsif new.data->>'reviewer' is distinct from old.data->>'reviewer' or new.data->>'decidedAt' is distinct from old.data->>'decidedAt' or new.data->>'reviewerId' is distinct from old.data->>'reviewerId' then
    raise exception 'Review attribution cannot be edited directly' using errcode='42501';
  end if;
  if new.data->>'closedAt' is distinct from old.data->>'closedAt' then
    if old.data->>'status'<>'CONFIRMED' or old.data->>'closedAt' is not null or length(btrim(coalesce(new.data->>'closureRationale','')))<10 then raise exception 'Invalid signal closure' using errcode='22023';end if;
    new.data:=new.data||jsonb_build_object('closedAt',now(),'closedBy',actor,'closedById',auth.uid());
  end if;
  return new;
end $$;
create trigger zz_guard_signal_review before insert or update on public.pv_signals for each row execute function public.guard_signal_review();
revoke execute on function public.guard_signal_review() from public,anon,authenticated;

-- Interactive clients may edit catalog fields but cannot inject provenance-
-- bearing inputs. The trusted document-approval RPC runs as its owner.
create or replace function public.guard_document_approved_inputs() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if current_user='authenticated' then
    if tg_op='INSERT' and new.data ? 'documentDraftInputs' then raise exception 'Document evidence must be applied through review' using errcode='42501';
    elsif tg_op='UPDATE' and new.data->'documentDraftInputs' is distinct from old.data->'documentDraftInputs' then raise exception 'Document evidence must be applied through review' using errcode='42501'; end if;
  end if;
  return new;
end $$;
create trigger zz_guard_document_approved_inputs before insert or update on public.pv_products for each row execute function public.guard_document_approved_inputs();
revoke execute on function public.guard_document_approved_inputs() from public,anon,authenticated;
