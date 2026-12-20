-- Cutover only AFTER the new public client is live.
drop policy if exists public_catalog_read on public.pv_products;
drop policy if exists public_field_associate_intake on public.pv_cases;
revoke all on public.pv_products,public.pv_cases from anon;
drop policy if exists org_public_read on public.organizations;
revoke select (id,name,slug) on public.organizations from anon;
create policy organizations_staff_read on public.organizations for select to authenticated
  using (id=public.current_org_id());

-- Remove unused anonymous permissions from exposed tables, including future
-- accidental RLS policy changes. Public reporting works via narrow RPCs.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname='public'
  loop execute format('revoke all on table public.%I from anon',t.tablename); end loop;
end $$;
-- Restrict destructive account action; data retention requires an offline
-- controlled process, not a manager-accessible RPC.
revoke execute on function public.delete_my_organization() from public,anon,authenticated;
-- Trigger functions are not client endpoints.
revoke execute on function public.validate_product_document_association(),
  public.validate_product_document_current_version(),public.validate_product_document_version(),
  public.validate_product_document_version_lifecycle() from public,anon,authenticated;
-- current_org_id is used by authenticated RLS, not an anonymous API.
revoke execute on function public.current_org_id() from public,anon;
grant execute on function public.current_org_id() to authenticated,service_role;

-- Canonical staff role helper does not accept a caller-selected identity.
create or replace function public.current_staff_role() returns text
language sql stable security definer set search_path='' as $$
  select role from public.profiles where id=auth.uid()
$$;
revoke all on function public.current_staff_role() from public,anon;
grant execute on function public.current_staff_role() to authenticated,service_role;

-- RESTRICTIVE policies combine with existing organization restrictions.
-- Catalog writes are manager-only, while product-document review remains via
-- its existing explicitly authorized privileged RPC.
create policy product_manager_insert on public.pv_products as restrictive for insert to authenticated
  with check(public.current_staff_role()='PV_MANAGER');
create policy product_manager_update on public.pv_products as restrictive for update to authenticated
  using(public.current_staff_role()='PV_MANAGER') with check(public.current_staff_role()='PV_MANAGER');
create policy product_manager_delete on public.pv_products as restrictive for delete to authenticated
  using(public.current_staff_role()='PV_MANAGER');
-- Cases must never be deleted by ordinary interactive clients.
revoke delete on public.pv_cases from authenticated;
create policy case_staff_insert on public.pv_cases as restrictive for insert to authenticated
  with check(public.current_staff_role() in ('FIELD_ASSOCIATE','PV_COORDINATOR','PV_MANAGER'));
create policy case_staff_update on public.pv_cases as restrictive for update to authenticated
  using(public.current_staff_role() in ('FIELD_ASSOCIATE','PV_COORDINATOR','PV_MANAGER'))
  with check(public.current_staff_role() in ('FIELD_ASSOCIATE','PV_COORDINATOR','PV_MANAGER'));

-- Evidence snapshots are append-only. No user can overwrite a previous
-- snapshot; reviewer refresh creates a new snapshot as already implemented.
revoke update,delete on public.pv_psur_evidence_snapshots,public.pv_psur_evidence_links from authenticated;
create policy snapshot_author_insert on public.pv_psur_evidence_snapshots as restrictive for insert to authenticated
  with check(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'));
create policy snapshot_link_author_insert on public.pv_psur_evidence_links as restrictive for insert to authenticated
  with check(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'));

create policy literature_author_insert on public.pv_literature_runs as restrictive for insert to authenticated
  with check(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'));
create policy literature_author_update on public.pv_literature_runs as restrictive for update to authenticated
  using(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER')) with check(public.current_staff_role() in ('PV_COORDINATOR','PV_MANAGER'));
create policy literature_manager_delete on public.pv_literature_runs as restrictive for delete to authenticated
  using(public.current_staff_role()='PV_MANAGER');

-- Audit entries from existing client operations are still accepted, but the
-- actor, role, timestamp, and organization are now derived server-side.
create or replace function public.stamp_client_audit_actor() returns trigger
language plpgsql security definer set search_path='' as $$
declare p public.profiles%rowtype;
begin
  if auth.uid() is not null and current_setting('request.jwt.claim.role',true) is distinct from 'service_role' then
    select * into p from public.profiles where id=auth.uid();
    if not found or p.organization_id is distinct from new.organization_id then
      -- The public-reporting RPC may accept a signed-in reporter from a
      -- different organization. Direct writes remain constrained by RLS.
      if new.data->>'user'='Public reporter' and new.data->>'action'='CASE_CREATED' then
        return new;
      end if;
      raise exception 'Invalid audit actor' using errcode='42501';
    end if;
    new.occurred_at:=now();
    new.data:=new.data||jsonb_build_object('id',new.id,'user',p.full_name,'role',p.role,'timestamp',new.occurred_at,'actorId',p.id);
  end if;
  return new;
end $$;
-- Use a name that sorts after the tenant auto-fill trigger.
create trigger zz_stamp_client_audit_actor before insert on public.pv_audit_events
for each row execute function public.stamp_client_audit_actor();
revoke execute on function public.stamp_client_audit_actor() from public,anon,authenticated;
revoke update,delete on public.pv_audit_events,public.pv_product_profile_field_audit from authenticated;

-- Tenant references cannot be linked through merely knowing a foreign ID.
create unique index if not exists sec_pv_products_tenant_id on public.pv_products(id,organization_id);
create unique index if not exists sec_pv_drafts_tenant_id on public.pv_psur_drafts(id,organization_id);
create unique index if not exists sec_pv_intake_conversations_tenant_id on public.pv_intake_conversations(id,organization_id);
create unique index if not exists sec_pv_external_evidence_tenant_id on public.pv_external_evidence(id,organization_id);
create unique index if not exists sec_pv_monitoring_runs_tenant_id on public.pv_product_monitoring_runs(id,organization_id);
create unique index if not exists sec_pv_snapshots_tenant_id on public.pv_psur_evidence_snapshots(id,organization_id);
alter table public.pv_literature_runs add constraint sec_literature_product_tenant foreign key(product_id,organization_id) references public.pv_products(id,organization_id) not valid;
alter table public.pv_product_evidence_matches add constraint sec_evidence_match_product_tenant foreign key(product_id,organization_id) references public.pv_products(id,organization_id) not valid;
alter table public.pv_product_evidence_matches add constraint sec_evidence_match_run_tenant foreign key(monitoring_run_id,organization_id) references public.pv_product_monitoring_runs(id,organization_id) not valid;
alter table public.pv_psur_evidence_links add constraint sec_link_evidence_tenant foreign key(evidence_id,organization_id) references public.pv_external_evidence(id,organization_id) not valid;
alter table public.pv_psur_evidence_links add constraint sec_link_snapshot_tenant foreign key(snapshot_id,organization_id) references public.pv_psur_evidence_snapshots(id,organization_id) not valid;
alter table public.pv_intake_messages add constraint sec_message_conversation_tenant foreign key(conversation_id,organization_id) references public.pv_intake_conversations(id,organization_id) not valid;
alter table public.pv_psur_evidence_snapshots add constraint sec_snapshot_product_tenant foreign key(product_id,organization_id) references public.pv_products(id,organization_id) not valid;
alter table public.pv_psur_evidence_snapshots add constraint sec_snapshot_draft_tenant foreign key(psur_draft_id,organization_id) references public.pv_psur_drafts(id,organization_id) not valid;
create or replace function public.validate_psur_tenant_product() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.data->>'productId' is null or not exists(select 1 from public.pv_products p where p.id=new.data->>'productId' and p.organization_id=new.organization_id) then
   raise exception 'Product must belong to the draft organization' using errcode='23503';
 end if;
 return new;
end $$;
create trigger zz_sec_psur_tenant_product before insert or update of data,organization_id on public.pv_psur_drafts
for each row execute function public.validate_psur_tenant_product();
revoke execute on function public.validate_psur_tenant_product() from public,anon,authenticated;
-- Pin helper search paths reported by the security advisor.
alter function public.document_schedule_ready(jsonb) set search_path=public,pg_temp;
alter function public.document_profile_missing(jsonb) set search_path=public,pg_temp;
