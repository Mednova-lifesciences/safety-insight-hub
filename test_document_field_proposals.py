import asyncio
import pytest
from fastapi import HTTPException, BackgroundTasks
from src.server.ai.document_proposals import REGISTRY, build_proposals, extraction_instructions, approved_draft_inputs, iso_date
from src.server.routes import ai_product_documents as route
from src.server.dependencies import AuthenticatedUser


def test_no_evidence_no_application_proposal():
 assert build_proposals({"extracted_fields":{"catalog.name":{"value":"Invented","source_text":"Not on page"}}},"NGC EXPECTORANT") == []


def test_dates_are_not_relabelled_as_ibd():
 payload={"extracted_fields":{"catalog.expiryDate":{"value":"30TH JANUARY, 2024","source_text":"expires on 30TH JANUARY, 2024","source":"Page 1"}}}
 rows=build_proposals(payload,"--- page 1 ---\nThis certificate expires on 30TH JANUARY, 2024")
 assert [x["target_key"] for x in rows] == ["catalog.expiryDate"]
 assert rows[0]["proposed_value"] == "2024-01-30"
 assert "Never substitute Nigerian authorisation" in next(x for x in REGISTRY if x['key']=='psur.ibd')['description']


def test_missing_or_nil_dates_do_not_get_invented():
 assert iso_date("NIL") is None
 assert build_proposals({"extracted_fields":{"psur.ibd":{"value":"NIL","source_text":"IBD NIL"}}},"IBD NIL") == []


def test_period_specific_input_keeps_its_reporting_period():
 rows=build_proposals({"extracted_fields":{"draft.exposureNigeriaInterval":{"value":"110500 bottles","source_text":"110500 bottles"}},"document_period":{"start":"2019-01-31","end":"2024-01-30"}},"110500 bottles")
 assert rows[0]["period_start"] == "2019-01-31"
 assert rows[0]["period_end"] == "2024-01-30"


def test_all_domains_are_in_the_extraction_prompt():
 prompt=extraction_instructions("SMPC")
 for key in ["catalog.name","profile.deviceClassification","psur.ibdUnavailableReason","draft.exposureMethod","draft.qppvEmail"]: assert key in prompt


def test_scheduled_prefill_obeys_the_same_period_guard():
 base={"value":"historic exposure","scope":"PERIOD","periodStart":"2019-01-31","periodEnd":"2024-01-30","reviewerId":"manager","approvedAt":"now"}
 data={"documentDraftInputs":{"exposureNigeriaInterval":base}}
 assert approved_draft_inputs(data,"2019-01-30","2024-01-30")[0]["exposureNigeriaInterval"]=="historic exposure"
 assert approved_draft_inputs(data,"2024-01-30","2029-01-30")[0]=={}


def test_application_processing_denies_field_associates():
 user=AuthenticatedUser("u","u@example.com","org","FIELD_ASSOCIATE")
 with pytest.raises(HTTPException) as error:
  asyncio.run(route.process_document_version(route.ProcessDocumentRequest(document_version_id="v"),BackgroundTasks(),user))
 assert error.value.status_code == 403


def test_application_processing_never_claims_another_tenant(monkeypatch):
 async def version(_): return {"organization_id":"other"}
 monkeypatch.setattr(route,"_get_document_version",version)
 user=AuthenticatedUser("u","u@example.com","org","PV_MANAGER")
 with pytest.raises(HTTPException) as error:
  asyncio.run(route.process_document_version(route.ProcessDocumentRequest(document_version_id="v"),BackgroundTasks(),user))
 assert error.value.status_code == 404


def test_master_tables_are_evidence_backed_and_period_scoped():
 text="Each tablet contains 500 mg paracetamol.\nAnalgesic.\n2020 | 1000 packs | 500–1000 patients"
 fields={
  "draft.compositionRows":{"value":[{"cells":["Paracetamol","500 mg per tablet","Analgesic"],"source_text":"Each tablet contains 500 mg paracetamol.","evidence":[{"source_text":"Analgesic."}]}]},
  "draft.annualExposureRows":{"value":[{"cells":["2020","1000 packs","500–1000 patients"],"source_text":"2020 | 1000 packs | 500–1000 patients"}]}}
 rows=build_proposals({"extracted_fields":fields,"document_period":{"start":"2020-01-01","end":"2020-12-31"}},text)
 assert {r["target_key"] for r in rows}==set(fields)
 assert next(r for r in rows if r["target_key"]=="draft.annualExposureRows")["period_end"]=="2020-12-31"
 assert len(build_proposals({"extracted_fields":fields},text))==1
 fields["draft.compositionRows"]["value"].append({"cells":["Invented","50 mg","Other"],"source_text":"Not in source"})
 assert build_proposals({"extracted_fields":fields},text)==[]


def test_full_smpc_uses_complete_saved_source_not_ai_summary():
 text="1. Name\nExample tablet\n4.8 Undesirable effects\nHeadache"
 payload={"extracted_fields":{"draft.rsiFullText":{"value":"AI summary","source_text":"Headache"}}}
 assert build_proposals(payload,text,category="PREVIOUS_PSUR",extraction_complete=True)==[]
 assert build_proposals(payload,text,category="SMPC",extraction_complete=False)==[]
 rows=build_proposals(payload,text,category="SMPC",extraction_complete=True)
 assert rows[0]["proposed_value"]==text
