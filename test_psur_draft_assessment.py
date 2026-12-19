from src.server.routes.ai_psur import draft_assessment_sources, validated_draft_assessments

def test_draft_sources_exclude_unapproved_and_patient_rows():
    d = {"inputs":{"indications":"Approved indication","rsiChanges":"different"},
         "documentEvidence":[
           {"inputKey":"indications","reviewerId":"reviewer","approvedAt":"2024-01-01","value":"Approved indication","documentVersionId":"v1"},
           {"inputKey":"rsiChanges","reviewerId":"reviewer","approvedAt":"2024-01-01","value":"Unapproved current value"},
           {"inputKey":"qppvEmail","reviewerId":"reviewer","approvedAt":"2024-01-01","value":"private"},
         ],
         "approvedExternalEvidence":[
           {"internalId":"x","inclusionStatus":"INCLUDE_IN_PSUR","title":"Article","originalUrl":"https://example.org/article"},
           {"internalId":"y","inclusionStatus":"PENDING_REVIEW","title":"Unreviewed"}
         ],
         "facts":{"interval":{"total":2},"cumulative":{"total":3},"lineListing":[{"patient":"private"}],"lateBreaking":[{"patient":"private"}],"signals":[{"reaction":"Rash","status":"POTENTIAL","rationale":"private"}]}}
    sources = draft_assessment_sources(d)
    assert [x["field"] for x in sources.values() if "field" in x] == ["indications"]
    assert "private" not in str(sources)
    assert "Unreviewed" not in str(sources)
    assert sources["CASE"]["post_dlp_count"] == 1
    assert sources["SIGNALS"]["signals"][0]["status"] == "POTENTIAL"
    proposals = validated_draft_assessments({"proposals":[
      {"key":"signalEvaluation","narrative":"Candidate, not confirmed","source_ids":["SIGNALS"]},
      {"key":"benefitEvaluation","narrative":"Invented","source_ids":["UNKNOWN"]},
      {"key":"qppvName","narrative":"Unauthorised","source_ids":["D1"]},
    ]},sources)
    assert len(proposals) == 1
    assert proposals[0]["key"] == "signalEvaluation"
