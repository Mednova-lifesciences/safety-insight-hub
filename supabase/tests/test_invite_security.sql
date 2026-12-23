-- Synthetic transaction; all test records are rolled back.
begin;
insert into public.organizations(id,name,slug,invite_code) values ('91000000-0000-4000-8000-000000000001','Synthetic Invitation A','security-invite-a','unused');
insert into auth.users(id,email) values ('92000000-0000-4000-8000-000000000001','invite-manager@example.invalid'),('92000000-0000-4000-8000-000000000002','invite-field@example.invalid'),('92000000-0000-4000-8000-000000000003','invite-recipient@example.invalid');
insert into public.profiles(id,organization_id,role,full_name,email) values ('92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','PV_MANAGER','Synthetic Manager','invite-manager@example.invalid'),('92000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','FIELD_ASSOCIATE','Synthetic Field','invite-field@example.invalid');
set local role authenticated;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000002',true);
do $$ begin
  begin perform public.issue_organization_invite('invite-recipient@example.invalid','PV_COORDINATOR');raise exception 'Field associate issued invite';exception when insufficient_privilege then null;end;
  begin perform public.redeem_organization_invite('fake','invite-recipient@example.invalid','92000000-0000-4000-8000-000000000003','Fake');raise exception 'Client called redemption';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
select set_config('security.test_invite',public.issue_organization_invite('invite-recipient@example.invalid','FIELD_ASSOCIATE'),true);
do $$ begin
  begin perform public.issue_organization_invite('invite-recipient@example.invalid','PV_MANAGER');raise exception 'Manager invite role escalation';exception when sqlstate '22023' then null;end;
end $$;
reset role;
set local role service_role;
do $$ declare token text:=current_setting('security.test_invite'); result jsonb;
begin
  if public.check_organization_invite(token,'wrong@example.invalid') is not null then raise exception 'Wrong email allowed';end if;
  result:=public.redeem_organization_invite(token,'invite-recipient@example.invalid','92000000-0000-4000-8000-000000000003','Synthetic Recipient');
  if result->>'role'<>'FIELD_ASSOCIATE' then raise exception 'Invitation role changed';end if;
  begin perform public.redeem_organization_invite(token,'invite-recipient@example.invalid','92000000-0000-4000-8000-000000000003','Synthetic Recipient');raise exception 'Invitation reused';exception when sqlstate '22023' then null;end;
end $$;
reset role;
select (select role='FIELD_ASSOCIATE' from public.profiles where id='92000000-0000-4000-8000-000000000003') as assigned_role_verified,true as all_assertions_passed;
rollback;
