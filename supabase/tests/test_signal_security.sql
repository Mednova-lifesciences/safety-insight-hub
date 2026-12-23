-- Synthetic transaction; no production records are committed.
begin;
insert into public.organizations(id,name,slug,invite_code) values ('91000000-0000-4000-8000-000000000001','Synthetic Security A','security-test-a','synthetic-not-real-a'),('91000000-0000-4000-8000-000000000002','Synthetic Security B','security-test-b','synthetic-not-real-b');
insert into public.pv_products(id,organization_id,data) values ('SECURITY-TEST-A','91000000-0000-4000-8000-000000000001','{"name":"Synthetic Product A"}'),('SECURITY-TEST-B','91000000-0000-4000-8000-000000000002','{"name":"Synthetic Product B"}');
insert into auth.users(id,email) values ('92000000-0000-4000-8000-000000000001','security-test-coord@example.invalid'),('92000000-0000-4000-8000-000000000002','security-test-manager@example.invalid');
insert into public.profiles(id,organization_id,role,full_name,email) values ('92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','PV_COORDINATOR','Synthetic Coordinator','security-test-coord@example.invalid'),('92000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','PV_MANAGER','Synthetic Manager','security-test-manager@example.invalid');
set local role authenticated;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
do $$ begin
  begin perform public.sync_pv_psur_schedule('SECURITY-TEST-A');raise exception 'Unauthorized schedule sync allowed';exception when insufficient_privilege then null;end;
  begin perform public.e2b_c17_assert_actor();raise exception 'Internal helper directly executable';exception when insufficient_privilege then null;end;
  insert into public.pv_signals(id,data) values('SECURITY-SIGNAL','{"status":"POTENTIAL","productId":"SECURITY-TEST-A","product":"Synthetic Product A","reaction":"Synthetic reaction"}');
  begin update public.pv_signals set data=data||'{"status":"CONFIRMED","rationale":"Forged decision"}' where id='SECURITY-SIGNAL';raise exception 'Unauthorized confirmation allowed';exception when insufficient_privilege then null;end;
  begin insert into public.pv_signals(id,data) values('SECURITY-BAD-SIGNAL','{"status":"POTENTIAL","productId":"SECURITY-TEST-B"}');raise exception 'Cross-tenant signal allowed';exception when foreign_key_violation then null;end;
  update public.pv_signals set data=data||'{"status":"UNDER_REVIEW","reviewer":"forged"}' where id='SECURITY-SIGNAL';
end $$;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000002',true);
do $$ begin
  perform public.sync_pv_psur_schedule('SECURITY-TEST-A');
  begin update public.pv_products set data=data||'{"documentDraftInputs":{"forged":"value"}}' where id='SECURITY-TEST-A';raise exception 'Forged document evidence allowed';exception when insufficient_privilege then null;end;
  update public.pv_signals set data=data||'{"status":"CONFIRMED","rationale":"Synthetic manager assessment","reviewer":"forged"}' where id='SECURITY-SIGNAL';
  update public.pv_signals set data=data||'{"closedAt":"2000-01-01","closedBy":"forged","closureRationale":"Synthetic closure rationale"}' where id='SECURITY-SIGNAL';
end $$;
reset role;
select (select data->>'status'='CONFIRMED' and data->>'reviewer'='Synthetic Manager' and data->>'closedBy'='Synthetic Manager' and data->>'closedAt'<>'2000-01-01' from public.pv_signals where id='SECURITY-SIGNAL') as authorized_review_and_closure, true as all_assertions_passed;
rollback;
