"""Exercise the manager RPC in a rollback-only transaction against a configured DB.
Usage: python scripts/check-document-field-application.py --env-file PATH
No test write is committed; credentials are never printed.
"""
import argparse
import json
from pathlib import Path
import uuid
from dotenv import dotenv_values
import psycopg2
from psycopg2.extras import Json

parser=argparse.ArgumentParser();parser.add_argument("--env-file",required=True);args=parser.parse_args()
cfg=dotenv_values(args.env_file)
connection=psycopg2.connect(cfg["DATABASE_URL"],connect_timeout=15)
connection.autocommit=False
checks=[]
try:
 with connection.cursor() as cursor:
  cursor.execute("select to_regclass('public.pv_product_document_field_proposals')")
  if cursor.fetchone()[0] is None:
   cursor.execute((Path(__file__).resolve().parents[1]/"supabase/migrations/20261218000600_apply_document_evidence.sql").read_text(encoding="utf-8"))
  cursor.execute((Path(__file__).resolve().parents[1]/"supabase/migrations/20261218000700_require_schedule_approval_rationale.sql").read_text(encoding="utf-8"))
  cursor.execute("""select p.id,p.organization_id,e.id,e.document_id,e.document_version_id,e.product_id
  from public.profiles p join public.pv_product_document_extractions e on e.organization_id=p.organization_id
  join public.pv_product_documents d on d.id=e.document_id and d.current_version_id=e.document_version_id
  where p.role='PV_MANAGER' and e.product_id='drug-sygen-17' limit 1""")
  manager,org,extraction,document,version,product=cursor.fetchone()
  cursor.execute("select data->'packSize' from public.pv_products where id=%s",(product,));original=cursor.fetchone()[0]
  def authenticated(uid=manager):
   cursor.execute("reset role")
   cursor.execute("select set_config('request.jwt.claim.sub',%s,true)",(str(uid),))
   cursor.execute("select set_config('request.jwt.claims',%s,true)",(json.dumps({"sub":str(uid),"role":"authenticated"}),))
   cursor.execute("set local role authenticated")
  def proposal(target='catalog.packSize',value='105 mL'):
   cursor.execute("reset role");pid='pdp-test-'+str(uuid.uuid4())
   # Keep test source/version uniqueness without altering any historical document.
   cursor.execute("delete from public.pv_product_document_field_proposals where organization_id=%s and document_version_id=%s and target_key=%s",(org,version,target))
   cursor.execute("""insert into public.pv_product_document_field_proposals(id,organization_id,product_id,extraction_id,document_id,document_version_id,target_key,source_field,proposed_value,source_quote)
   values(%s,%s,%s,%s,%s,%s,%s,'test',%s,'rollback-only fixture')""",(pid,org,product,extraction,document,version,target,Json(value)))
   authenticated();return pid
  def apply(pid,expected,action='APPROVED',reason='Rollback-only test',edited=None,start=None,end=None):
   cursor.execute("select public.apply_product_document_proposal(%s,%s,%s,%s,%s,%s,%s)",(pid,action,Json(expected),Json(edited),reason,start,end));return cursor.fetchone()[0]
  def denied(callback,fragment):
   cursor.execute("savepoint rejected_action")
   try:callback()
   except psycopg2.Error as error:
    assert fragment.lower() in str(error).lower(),str(error)
    cursor.execute("rollback to savepoint rejected_action")
   else:raise AssertionError('Expected denied action: '+fragment)
  pid=proposal();denied(lambda:apply(pid,'stale value'),'current value changed');checks.append('stale preview rejected')
  denied(lambda:apply(pid,original,reason=''),'reason is required');checks.append('conflicting replacement requires reason')
  result=apply(pid,original);assert result['status']=='APPLIED'
  cursor.execute("select data->>'packSize' from public.pv_products where id=%s",(product,));assert cursor.fetchone()[0]=='105 mL';checks.append('manager approval updates saved catalogue')
  assert apply(pid,'stale')['status']=='ALREADY_APPLIED';checks.append('repeated application is idempotent')
  pid=proposal('catalog.packSize','106 mL');result=apply(pid,'105 mL',action='REJECTED')
  cursor.execute("select data->>'packSize' from public.pv_products where id=%s",(product,));assert cursor.fetchone()[0]=='105 mL';checks.append('rejection leaves catalogue unchanged')
  pid=proposal('catalog.packSize','107 mL')
  cursor.execute("reset role");cursor.execute("select id from public.profiles where role='PV_COORDINATOR' limit 1");coordinator=cursor.fetchone()[0]
  authenticated(coordinator)
  denied(lambda:apply(pid,'105 mL'),'Only a PV Manager');authenticated();checks.append('coordinator cannot apply manager decisions')
  denied(lambda:apply('does-not-exist','105 mL'),'not found in this organization');checks.append('unavailable tenant proposal rejected')
  pid=proposal('draft.exposureNigeriaInterval','historical exposure')
  denied(lambda:apply(pid,None),'reporting period');checks.append('period-specific evidence requires dates')
  result=apply(pid,None,start='2019-01-31',end='2024-01-30');assert result['status']=='APPLIED';checks.append('approved report inputs persist with source period')
  pid=proposal('profile.formulation','Rollback fixture formulation')
  cursor.execute("select profile->'formulation' from public.pv_product_search_profiles where product_id=%s and status='ACTIVE' order by version desc limit 1",(product,));current=cursor.fetchone()[0]
  result=apply(pid,current);assert result['status']=='APPLIED'
  cursor.execute("select profile->>'formulation' from public.pv_product_search_profiles where product_id=%s and status='ACTIVE' order by version desc limit 1",(product,));assert cursor.fetchone()[0]=='Rollback fixture formulation';checks.append('profile approval updates existing Edit data')
  for target,value in [("psur.ibdUnavailableReason","Source states IBD NIL"),("psur.intervalMonths",60),("psur.manualPeriod.startDate","2019-01-31"),("psur.manualPeriod.dlp","2024-01-30"),("psur.manualPeriod.rationale","Explicit initial period; IBD unavailable")]:
   pid=proposal(target,value)
   cursor.execute("select data#>%s::text[] from public.pv_products where id=%s",(['psur']+target.split('.')[1:],product));prior=cursor.fetchone()[0]
   result=apply(pid,prior)
  assert result['scheduleReady'] is True
  cursor.execute("select reporting_period_start::text,data_lock_point::text from public.pv_psur_schedules where product_id=%s",(product,));assert cursor.fetchone()==('2019-01-30','2024-01-30');checks.append('approved initial schedule produces matching calendar dates')
  cursor.execute("savepoint ibd_schedule");cursor.execute("reset role")
  cursor.execute("update public.pv_products set data=jsonb_set(data,'{psur}',%s::jsonb) where id=%s",(json.dumps({"ibd":"2019-01-31","intervalMonths":12}),product));authenticated()
  cursor.execute("select public.sync_pv_psur_schedule(%s)",(product,))
  cursor.execute("select data_lock_point::text,submission_deadline>=current_date from public.pv_psur_schedules where product_id=%s",(product,));assert cursor.fetchone()[1] is True
  cursor.execute("rollback to savepoint ibd_schedule");checks.append('IBD schedule matches calendar upcoming-period selection')
  pid=proposal('catalog.packSize','108 mL')
  cursor.execute("savepoint replaced_source");cursor.execute("reset role");cursor.execute("update public.pv_product_documents set current_version_id=null where id=%s",(document,));authenticated()
  denied(lambda:apply(pid,'105 mL'),'newer version');cursor.execute("rollback to savepoint replaced_source");checks.append('stale document version cannot update product')
  cursor.execute("reset role");cursor.execute("select id from public.profiles where role='PV_MANAGER' and organization_id<>%s limit 1",(org,));other=cursor.fetchone()
  if other:
   authenticated(other[0]);denied(lambda:apply(pid,'105 mL'),'not found in this organization');authenticated();checks.append('another organization manager cannot apply this proposal')
  cursor.execute("select count(*) from public.pv_audit_events where organization_id=%s and data->>'action'='DOCUMENT_FIELD_APPLIED' and data->>'entityId'=%s",(org,product));assert cursor.fetchone()[0]>=3;checks.append('applied changes are audited')
 print(json.dumps({"checks":checks,"passed":len(checks),"committed_test_writes":False},indent=2))
finally:
 connection.rollback();connection.close()
