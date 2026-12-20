begin;
insert into public.organizations(id,name,slug,invite_code) values ('91000000-0000-4000-8000-000000000001','Synthetic Security A','security-test-a','synthetic-not-real-a');
insert into public.pv_products(id,organization_id,data) values ('SECURITY-TEST-A','91000000-0000-4000-8000-000000000001','{"name":"Synthetic Product","documentDraftInputs":{"mahName":{"value":"Synthetic MAH","scope":"PRODUCT","reviewerId":"trusted","approvedAt":"2026-01-01"}}}');
insert into auth.users(id,email) values ('92000000-0000-4000-8000-000000000001','security-test-psur@example.invalid');
insert into public.profiles(id,organization_id,role,full_name,email) values ('92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','PV_MANAGER','Synthetic Manager','security-test-psur@example.invalid');
set local role authenticated;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
do $$
declare doc jsonb:='[{"inputKey":"mahName","value":"Synthetic MAH","scope":"PRODUCT","reviewerId":"trusted","approvedAt":"2026-01-01"}]';
 facts jsonb:='{"takenAt":"2026-01-01","interval":{"total":0}}';
 period jsonb:='{"periodStart":"2025-01-01","dlp":"2025-12-31"}';
 payload text; hash text; ref jsonb;
begin
 begin update public.pv_products set data=data||'{"documentFieldSources":{"fake":true}}' where id='SECURITY-TEST-A';raise exception 'Forged field source accepted';exception when insufficient_privilege then null;end;
 insert into public.pv_psur_drafts(id,data) values('SECURITY-TEST-PSUR',jsonb_build_object('productId','SECURITY-TEST-A','periodStart','2025-01-01','dlp','2025-12-31','documentEvidence',doc));
 begin update public.pv_psur_drafts set data=jsonb_set(data,'{documentEvidence,0,reviewerId}','"forged"') where id='SECURITY-TEST-PSUR';raise exception 'Forged doc provenance accepted';exception when insufficient_privilege then null;end;
 payload:=jsonb_build_object('draftId','SECURITY-TEST-PSUR','productId','SECURITY-TEST-A','periodStart','2025-01-01','dlp','2025-12-31','facts',facts,'documentEvidence',doc,'templateVersion',2)::text;
 hash:=encode(sha256(convert_to(payload,'UTF8')),'hex');
 ref:=jsonb_build_object('takenAt','2026-01-01','immutableHash',hash,'templateVersion',2,'productId','SECURITY-TEST-A','reportingPeriod',period);
 begin
 insert into public.pv_psur_evidence_snapshots(id,organization_id,psur_draft_id,product_id,report_type,reporting_period,data_lock_point,jurisdiction,template_version,evidence_selection,document_version,immutable_hash,data) values('SECURITY-BAD-SNAPSHOT','91000000-0000-4000-8000-000000000001','SECURITY-TEST-PSUR','SECURITY-TEST-A','PSUR',period,'2025-12-31','NAFDAC','2',to_jsonb(payload),'draft-facts-v1','invalid',ref);
 raise exception 'Bogus hash accepted';exception when check_violation then null;end;
 insert into public.pv_psur_evidence_snapshots(id,organization_id,psur_draft_id,product_id,report_type,reporting_period,data_lock_point,jurisdiction,template_version,evidence_selection,document_version,immutable_hash,data) values('SECURITY-VALID-SNAPSHOT','91000000-0000-4000-8000-000000000001','SECURITY-TEST-PSUR','SECURITY-TEST-A','PSUR',period,'2025-12-31','NAFDAC','2',to_jsonb(payload),'draft-facts-v1',hash,ref);
 update public.pv_psur_drafts set data=data||jsonb_build_object('evidenceSnapshot',ref,'facts',facts) where id='SECURITY-TEST-PSUR';
 begin update public.pv_psur_drafts set data=jsonb_set(data,'{facts,interval,total}','99') where id='SECURITY-TEST-PSUR';raise exception 'Tampered facts accepted against snapshot';exception when check_violation then null;end;
 begin update public.pv_psur_drafts set data=jsonb_set(data,'{evidenceSnapshot,immutableHash}','"forged"') where id='SECURITY-TEST-PSUR';raise exception 'Nonexistent snapshot accepted';exception when check_violation then null;end;
 update public.pv_psur_drafts set data=data-'facts'-'evidenceSnapshot' where id='SECURITY-TEST-PSUR';
end $$;
reset role;
select true as all_psur_evidence_assertions_passed;
rollback;
