-- Deny by default for new application objects; future migrations explicitly
-- grant the API roles they need. Existing service role grants are unchanged.
alter default privileges for role postgres in schema public revoke all on tables from anon,authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon,authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon,authenticated;
alter default privileges for role postgres revoke execute on functions from public;
revoke truncate,references,trigger on all tables in schema public from anon,authenticated;
revoke all on all sequences in schema public from anon;

-- Stop unauthorized access even through direct API writes to the intake
-- configuration and line-list processing tables.
create policy intake_settings_admin_insert on public.pv_intake_settings as restrictive for insert to authenticated
with check(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'));
create policy intake_settings_admin_update on public.pv_intake_settings as restrictive for update to authenticated
using(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER')) with check(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'));
create policy intake_settings_admin_delete on public.pv_intake_settings as restrictive for delete to authenticated
using(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'));
do $$
declare t text;
begin
 foreach t in array array['pv_linelist_jobs','pv_linelist_issues'] loop
   execute format('create policy processing_role_scope on public.%I as restrictive for all to authenticated using(public.current_staff_role() in (''PV_COORDINATOR'',''PV_MANAGER'',''REVIEW_OFFICER'',''EVALUATOR'',''PEER_REVIEWER'')) with check(public.current_staff_role() in (''PV_COORDINATOR'',''PV_MANAGER'',''REVIEW_OFFICER'',''EVALUATOR'',''PEER_REVIEWER''))',t);
 end loop;
end $$;

-- Direct frontend activity logs have authenticated attribution, but their
-- descriptive claims remain explicitly client-reported. DB triggers below
-- separately record actual state changes without trusting client content.
create or replace function public.stamp_client_audit_actor() returns trigger
language plpgsql security invoker set search_path='' as $$
declare p public.profiles%rowtype;
begin
 if current_user='authenticated' then
   select * into p from public.profiles where id=auth.uid();
   if not found or p.organization_id is distinct from new.organization_id then
     raise exception 'Invalid audit actor' using errcode='42501';
   end if;
   new.occurred_at:=now();
   new.data:=new.data||jsonb_build_object('id',new.id,'user',p.full_name,'role',p.role,'timestamp',new.occurred_at,'actorId',p.id,'provenance','CLIENT_REPORTED');
 end if;
 return new;
end $$;
revoke execute on function public.stamp_client_audit_actor() from public,anon,authenticated;

create or replace function public.record_authoritative_state_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare row_id text; org uuid; actor text; actor_role text; actor_id uuid:=auth.uid();
  event_id text:='ae-'||gen_random_uuid()::text;
begin
 if tg_op='DELETE' then row_id:=old.id;org:=old.organization_id;
 else row_id:=new.id;org:=new.organization_id;end if;
 if tg_op='UPDATE' then if to_jsonb(old)=to_jsonb(new) then return new;end if;end if;
 if actor_id is not null then select full_name,role into actor,actor_role from public.profiles where id=actor_id;end if;
 insert into public.pv_audit_events(id,organization_id,occurred_at,data)
 values(event_id,org,now(),jsonb_build_object('id',event_id,'timestamp',now(),'user',coalesce(actor,'System / public intake'),'role',coalesce(actor_role,'SYSTEM'),'actorId',actor_id,'action','DATABASE_'||tg_op,'entity',tg_argv[0],'entityId',row_id,'provenance','DATABASE_VERIFIED','reason','Database state change'));
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke execute on function public.record_authoritative_state_change() from public,anon,authenticated;
create trigger authoritative_case_audit after insert or update or delete on public.pv_cases for each row execute function public.record_authoritative_state_change('Case');
create trigger authoritative_product_audit after insert or update or delete on public.pv_products for each row execute function public.record_authoritative_state_change('Product');
create trigger authoritative_signal_audit after insert or update or delete on public.pv_signals for each row execute function public.record_authoritative_state_change('Signal');
create trigger authoritative_draft_audit after insert or update or delete on public.pv_psur_drafts for each row execute function public.record_authoritative_state_change('PsurDraft');
create trigger authoritative_snapshot_audit after insert on public.pv_psur_evidence_snapshots for each row execute function public.record_authoritative_state_change('PsurEvidenceSnapshot');

-- JSON case product association: new or changed references must resolve to
-- the case's own tenant. Existing historic unmatched identifiers are not
-- rewritten or silently removed.
create or replace function public.validate_case_tenant_product() returns trigger
language plpgsql security definer set search_path='' as $$
declare pid text:=nullif(new.data->>'productId','');
begin
 if tg_op='UPDATE' and new.organization_id=old.organization_id and pid is not distinct from nullif(old.data->>'productId','') then return new;end if;
 if pid is not null and not exists(select 1 from public.pv_products p where p.id=pid and p.organization_id=new.organization_id) then
   raise exception 'Case product must belong to the same organization' using errcode='23503';end if;
 return new;
end $$;
create trigger zz_validate_case_tenant_product before insert or update on public.pv_cases for each row execute function public.validate_case_tenant_product();
revoke execute on function public.validate_case_tenant_product() from public,anon,authenticated;

-- Add tenant-aware foreign keys on related product metadata.
alter table public.pv_product_profile_versions add constraint sec_profile_version_product_tenant foreign key(product_id,organization_id) references public.pv_products(id,organization_id) not valid;
alter table public.pv_product_search_profiles add constraint sec_search_profile_product_tenant foreign key(product_id,organization_id) references public.pv_products(id,organization_id) not valid;
alter table public.pv_product_identifiers add constraint sec_identifier_product_tenant foreign key(product_id,organization_id) references public.pv_products(id,organization_id) not valid;
-- Production preflight found zero orphaned or mismatched rows for these
-- relationships. Validate without changing any existing records.
alter table public.pv_literature_runs validate constraint sec_literature_product_tenant;
alter table public.pv_product_evidence_matches validate constraint sec_evidence_match_product_tenant;
alter table public.pv_product_evidence_matches validate constraint sec_evidence_match_run_tenant;
alter table public.pv_psur_evidence_links validate constraint sec_link_evidence_tenant;
alter table public.pv_psur_evidence_links validate constraint sec_link_snapshot_tenant;
alter table public.pv_intake_messages validate constraint sec_message_conversation_tenant;
alter table public.pv_psur_evidence_snapshots validate constraint sec_snapshot_product_tenant;
alter table public.pv_psur_evidence_snapshots validate constraint sec_snapshot_draft_tenant;
alter table public.pv_product_profile_versions validate constraint sec_profile_version_product_tenant;
alter table public.pv_product_search_profiles validate constraint sec_search_profile_product_tenant;
alter table public.pv_product_identifiers validate constraint sec_identifier_product_tenant;
