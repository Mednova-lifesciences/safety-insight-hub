"""Rollback-only integration checks for atomic manager bulk document approval."""
import argparse,json,uuid
from pathlib import Path
from dotenv import dotenv_values
import psycopg2
from psycopg2.extras import Json
parser=argparse.ArgumentParser();parser.add_argument("--env-file",required=True);args=parser.parse_args()
connection=psycopg2.connect(dotenv_values(args.env_file)["DATABASE_URL"],connect_timeout=15)
checks=[]
try:
 with connection.cursor() as c:
  c.execute("select to_regprocedure('public.apply_product_document_proposals(jsonb,text)')")
  if c.fetchone()[0] is None:
   c.execute((Path(__file__).resolve().parents[1]/"supabase/migrations/20261219000000_bulk_apply_document_proposals.sql").read_text(encoding="utf-8"))
  c.execute("select id,organization_id from public.profiles where email='info@mednovalife.com'");manager,org=c.fetchone()
  c.execute("select e.id,e.document_id,e.document_version_id,e.product_id from public.pv_product_document_extractions e join public.pv_product_documents d on d.id=e.document_id and d.current_version_id=e.document_version_id where e.organization_id=%s and e.product_id='drug-sygen-17' order by e.created_at limit 2",(org,));sources=c.fetchall();product=sources[0][3]
  def auth(uid=manager):
   c.execute("reset role");c.execute("select set_config('request.jwt.claim.sub',%s,true)",(str(uid),));c.execute("select set_config('request.jwt.claims',%s,true)",(json.dumps({"sub":str(uid),"role":"authenticated"}),));c.execute('set local role authenticated')
  def create(source,target,value,start=None,end=None):
   c.execute('reset role');pid='bulk-test-'+str(uuid.uuid4());extraction,document,version,product=source
   c.execute('delete from public.pv_product_document_field_proposals where organization_id=%s and document_version_id=%s and target_key=%s',(org,version,target))
   c.execute("insert into public.pv_product_document_field_proposals(id,organization_id,product_id,extraction_id,document_id,document_version_id,target_key,source_field,proposed_value,source_quote,period_start,period_end) values(%s,%s,%s,%s,%s,%s,%s,'rollback-fixture',%s,'rollback-only',%s,%s)",(pid,org,product,extraction,document,version,target,Json(value),start,end));auth();return pid
  def saved(key):
   c.execute('select data->%s from public.pv_products where id=%s',(key,product));return c.fetchone()[0]
  def call(items):
   c.execute('select public.apply_product_document_proposals(%s,%s)',(Json(items),'Rollback-only manager bulk review'));return c.fetchone()[0]
  def denied(items,message):
   c.execute('savepoint denied_bulk')
   try:call(items)
   except psycopg2.Error as e:
    assert message.lower() in str(e).lower(),str(e);c.execute('rollback to savepoint denied_bulk')
   else:raise AssertionError('Expected denial: '+message)
  before=saved('packSize');form=saved('dosageForm')
  a=create(sources[0],'catalog.packSize','105 mL');b=create(sources[0],'catalog.dosageForm','TEST SYRUP')
  items=[{'proposal_id':a,'expected_current_value':before,'equivalent_proposal_ids':[]},{'proposal_id':b,'expected_current_value':'stale preview','equivalent_proposal_ids':[]}]
  denied(items,'current value changed');assert saved('packSize')==before
  c.execute('select review_status from public.pv_product_document_field_proposals where id=%s',(a,));assert c.fetchone()[0]=='PENDING';checks.append('stale field rolls back every earlier field and decision')
  items[1]['expected_current_value']=form;result=call(items);assert result['fields']==2 and result['appliedDecisions']==2;assert saved('packSize')=='105 mL';checks.append('manager batch saves all selected fields atomically')
  result=call(items);assert result['appliedDecisions']==0 and result['alreadyApplied']==2;checks.append('replayed batch is idempotent')
  eq=create(sources[1],'catalog.packSize','105 mL');result=call([{'proposal_id':a,'expected_current_value':'105 mL','equivalent_proposal_ids':[eq]}]);assert result['appliedDecisions']==1;checks.append('equivalent sources are approved together')
  other=create(sources[1],'catalog.packSize','106 mL');denied([{'proposal_id':a,'expected_current_value':'105 mL','equivalent_proposal_ids':[other]}],'conflicting source');checks.append('conflicting sources cannot silently overwrite the same field')
  c.execute('reset role');c.execute("select id from public.profiles where role='PV_COORDINATOR' limit 1");uid=c.fetchone()[0];auth(uid);denied(items,'Only a PV Manager');auth();checks.append('coordinators cannot approve a bulk batch')
  x=create(sources[0],'draft.exposureNigeriaInterval','Historic exposure','2019-01-31','2024-01-30');y=create(sources[1],'draft.exposureNigeriaInterval','Historic exposure','2024-01-31','2029-01-30')
  denied([{'proposal_id':x,'expected_current_value':None,'equivalent_proposal_ids':[y],'period_start':'2019-01-31','period_end':'2024-01-30'}],'different reporting periods');checks.append('identical text from different reporting periods is not merged')
 print(json.dumps({'passed':len(checks),'checks':checks,'committed_test_writes':False},indent=2))
finally:connection.rollback();connection.close()
