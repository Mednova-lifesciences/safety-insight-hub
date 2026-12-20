-- The recipient-bound invitation client and signup handler are now live.
-- No old reusable code can be disclosed through the API.
revoke execute on function public.get_organization_invite_code() from public,anon,authenticated;
update public.organizations set invite_code=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
