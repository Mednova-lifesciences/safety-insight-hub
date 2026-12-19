import pytest

from src.server.ai.document_proposals import build_proposals
from src.server.ai.strengths_and_forms import has_complete_strengths_and_forms


COMPOSITION = "Each 5ml contains:\nDiphenhydramine Hydrochloride 14.0 mg\nAmmonium Chloride Ph.Eur. 135.0mg"
FORM = "A clear dark red, Raspberry flavoured syrup"
STRENGTH = "Diphenhydramine Hydrochloride 14 mg and Ammonium Chloride 135 mg per 5 mL"


def field(value, quote, source="Composition"):
    return {"value": value, "source_text": quote, "source": source}


def combined(fields, text):
    return [row for row in build_proposals({"extracted_fields": fields}, text)
            if row["target_key"] == "draft.strengthsAndForms"]


@pytest.mark.parametrize("value", ["SYRUP", "Tablet", "Syrup 100 mL", "Syrup; Ammonium chloride 135 mg"])
def test_form_pack_size_and_liquid_without_dose_basis_are_not_complete(value):
    assert combined({"draft.strengthsAndForms": field(value, value)}, value) == []


def test_combines_cited_same_document_strength_and_form_without_losing_either_ingredient():
    rows = combined({"profile.strength": field(STRENGTH, COMPOSITION),
                     "profile.dosageForm": field("Syrup", FORM, "Pharmaceutical Form")}, COMPOSITION + "\n\n" + FORM)
    assert len(rows) == 1
    assert rows[0]["proposed_value"] == "Syrup; " + STRENGTH
    assert COMPOSITION in rows[0]["source_quote"] and FORM in rows[0]["source_quote"]
    assert "Composition" in rows[0]["source_reference"] and "Pharmaceutical Form" in rows[0]["source_reference"]


def test_completes_a_partial_model_value_using_the_supported_composition():
    text = COMPOSITION + "\n" + FORM
    fields = {"draft.strengthsAndForms": {"value": "Syrup; Diphenhydramine Hydrochloride 14 mg per 5 mL",
              "evidence": [{"source_text": COMPOSITION}, {"source_text": FORM}]},
              "profile.strength": field(STRENGTH, COMPOSITION), "profile.dosageForm": field("Syrup", FORM)}
    assert "Ammonium Chloride 135 mg" in combined(fields, text)[0]["proposed_value"]


def test_does_not_invent_a_dose_denominator_or_change_an_ingredient_name():
    for value in ["Syrup; Diphenhydramine Hydrochloride 14 mg and Ammonium Chloride 135 mg per 10 mL",
                  "Syrup; Diphenhydramine Hydrochloride 14 mg and Ammonium Citrate 135 mg per 5 mL"]:
        assert combined({"draft.strengthsAndForms": {"value": value,
            "evidence": [{"source_text": COMPOSITION}, {"source_text": FORM}]}}, COMPOSITION + "\n" + FORM) == []


def test_never_uses_pack_volume_as_the_dose_basis():
    text = "Ammonium chloride 135 mg\nSyrup 100 mL"
    fields = {"profile.strength": field("Ammonium chloride 135 mg", "Ammonium chloride 135 mg"),
              "profile.dosageForm": field("Syrup", "Syrup 100 mL")}
    assert combined(fields, text) == []
    text = COMPOSITION + "\n" + FORM + "\nPack size: 100 mL"
    value = "Syrup; Diphenhydramine Hydrochloride 14 mg and Ammonium Chloride 135 mg per 100 mL"
    assert combined({"draft.strengthsAndForms": field(value, text)}, text) == []


def test_accepts_sourced_solid_strengths_and_percent_concentrations():
    for value in ["Paracetamol 500 mg tablets", "Hydrocortisone 0.5% solution", "Example 250 mg capsules; Example 500 mg tablets"]:
        assert has_complete_strengths_and_forms(value)
        assert combined({"draft.strengthsAndForms": field(value, value)}, value)[0]["proposed_value"] == value


def test_accepts_nested_fields_but_requires_both_excerpts_in_the_document():
    fields = {"profile": {"strength": field(STRENGTH, COMPOSITION), "dosageForm": field("Syrup", FORM)}}
    assert combined(fields, COMPOSITION + "\n" + FORM)
    assert combined(fields, COMPOSITION) == []


def test_does_not_claim_a_single_page_when_the_sources_span_pages():
    text = "--- page 1 ---\n" + COMPOSITION + "\n--- page 2 ---\n" + FORM
    fields = {"profile.strength": field(STRENGTH, COMPOSITION, "page 1 composition"),
              "profile.dosageForm": field("Syrup", FORM, "page 2 pharmaceutical form")}
    row = combined(fields, text)[0]
    assert row["page_number"] is None
    assert "page 1" in row["source_reference"] and "page 2" in row["source_reference"]


def test_does_not_change_other_destinations_when_combined_field_is_incomplete():
    rows = build_proposals({"extracted_fields": {"draft.strengthsAndForms": field("SYRUP", "SYRUP"),
                           "catalog.dosageForm": field("SYRUP", "SYRUP")}}, "SYRUP")
    assert [row["target_key"] for row in rows] == ["catalog.dosageForm"]
