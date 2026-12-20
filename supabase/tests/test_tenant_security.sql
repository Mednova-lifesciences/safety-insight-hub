-- Synthetic transaction; no production records are committed.
begin;
insert into public.organizations(id,name,slug,invite_code) values ('91000000-0000-4000-8000-000000000001','Synthetic Security A','security-test-a','synthetic-not-a-real-invite'),('91000000-0000-4000-8000-000000000002','Synthetic Security B','security-test-b','synthetic-not-a-real-invite-b');
insert into public.pv_products(id,organization_id,data) values ('SECURITY-TEST-A','91000000-0000-4000-8000-000000000001','{"name":"Synthetic Product A","documentDraftInputs":{"secret":"test-only"}}'),('SECURITY-TEST-B','91000000-0000-4000-8000-000000000002','{"name":"Synthetic Product B","documentDraftInputs":{"secret":"test-only"}}');
insert into auth.users(id,email) values ('92000000-0000-4000-8000-000000000001','security-test-field@example.invalid'),('92000000-0000-4000-8000-000000000002','security-test-manager@example.invalid');
insert into public.profiles(id,organization_id,role,full_name,email) values ('92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','FIELD_ASSOCIATE','Synthetic Field','security-test-field@example.invalid'),('92000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','PV_MANAGER','Synthetic Manager','security-test-manager@example.invalid');
set local role anon;
do $$
begin
  begin perform count(*) from public.pv_products; raise exception 'anon catalog accessible'; exception when insufficient_privilege then null; end;
  begin perform count(name) from public.organizations; raise exception 'anon organization directory accessible'; exception when insufficient_privilege then null; end;
  begin insert into public.pv_cases(id,organization_id,data) values('FORGED','91000000-0000-4000-8000-000000000001','{}'); raise exception 'anon direct case insert allowed'; exception when insufficient_privilege then null; end;
  if public.public_reporting_products('security-test-a') <> '[{"id":"SECURITY-TEST-A","name":"Synthetic Product A"}]'::jsonb then raise exception 'Unsafe public catalog'; end if;
  begin perform public.public_reporting_submit('security-test-a','{"productId":"SECURITY-TEST-B","product":"Fake","reaction":"Synthetic reaction","reporter":{"name":"Synthetic reporter"},"patient":{"identifier":"SYNTHETIC"},"suspectProducts":[{}],"reactions":[{}]}'); raise exception 'Cross-tenant submission allowed'; exception when sqlstate '22023' then null; end;
  perform public.public_reporting_submit('security-test-a','{"productId":"SECURITY-TEST-A","product":"Fake","reaction":"Synthetic reaction","reporter":{"name":"Synthetic reporter"},"patient":{"identifier":"SYNTHETIC"},"suspectProducts":[{}],"reactions":[{"codedTerm":"forged"}],"workflowStep":"CLOSED","assignedTo":"attacker","id":"forged"}');
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
do $$ declare n integer;
begin
  select count(*) into n from public.pv_products where id in ('SECURITY-TEST-A','SECURITY-TEST-B');
  if n<>1 then raise exception 'tenant read boundary failed'; end if;
  update public.pv_products set data='{"name":"Tampered"}' where id='SECURITY-TEST-A'; get diagnostics n = row_count;
  if n<>0 then raise exception 'field associate product update allowed'; end if;
  begin perform public.delete_my_organization(); raise exception 'org deletion allowed'; exception when insufficient_privilege then null; end;
  begin update public.pv_psur_evidence_snapshots set data='{}' where organization_id='91000000-0000-4000-8000-000000000001'; raise exception 'snapshot alteration allowed'; exception when insufficient_privilege then null; end;
  begin update public.profiles set role='PV_MANAGER' where id=auth.uid(); raise exception 'privilege escalation allowed'; exception when raise_exception then if sqlerrm='privilege escalation allowed' then raise; end if; end;
  insert into public.pv_audit_events(id,organization_id,occurred_at,data) values('SECURITY-TEST-AUDIT','91000000-0000-4000-8000-000000000001','2000-01-01','{"user":"forged","role":"PV_MANAGER","action":"TEST"}');
end $$;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000002',true);
do $$ declare n integer;
begin
  update public.pv_products set data=data||'{"name":"Authorized edit"}' where id='SECURITY-TEST-A'; get diagnostics n=row_count;
  if n<>1 then raise exception 'manager valid catalog edit failed'; end if;
  update public.pv_products set data='{"name":"Tampered"}' where id='SECURITY-TEST-B'; get diagnostics n=row_count;
  if n<>0 then raise exception 'manager cross-tenant mutation allowed'; end if;
  begin insert into public.pv_psur_drafts(id,organization_id,data) values('SECURITY-TEST-PSUR','91000000-0000-4000-8000-000000000001','{"productId":"SECURITY-TEST-B"}'); raise exception 'cross-tenant PSUR product allowed'; exception when foreign_key_violation then null; end;
end $$;
reset role;
select (select count(*)=1 from public.pv_cases where organization_id='91000000-0000-4000-8000-000000000001' and data->>'workflowStep'='INTAKE' and data->>'assignedTo'='Field Associate' and data->>'product'='Synthetic Product A' and data->'reactions'->0->'codedTerm'='null'::jsonb) as public_submission_sanitized,
(select data->>'user'='Synthetic Field' and data->>'role'='FIELD_ASSOCIATE' and occurred_at>'2026-01-01' from public.pv_audit_events where id='SECURITY-TEST-AUDIT') as audit_actor_stamped,
(select count(*)>=1 from public.pv_audit_events where organization_id='91000000-0000-4000-8000-000000000001' and data->>'provenance'='DATABASE_VERIFIED' and data->>'entityId'='SECURITY-TEST-A') as authoritative_audit_written,
true as all_assertions_passed;
rollback;
