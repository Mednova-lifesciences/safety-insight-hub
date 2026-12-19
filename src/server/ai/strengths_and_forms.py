"""Build a reviewable strength/form value from one document's cited composition."""
from decimal import Decimal
import json
from pathlib import Path
import re

from .product_document_evidence import field_evidence

_RULES = json.loads((Path(__file__).resolve().parents[2] / "shared/strength-form-rules.json").read_text())
_QUANTITY = re.compile(_RULES["quantityPattern"], re.I)
_FORM = re.compile(_RULES["formPattern"], re.I)
_LIQUID = re.compile(_RULES["liquidPattern"], re.I)
_BASIS = re.compile(_RULES["basisPattern"], re.I)
_UNITS = {"microgram": "mcg", "micrograms": "mcg", "\u00b5g": "mcg", "\u03bcg": "mcg", "milligram": "mg", "milligrams": "mg", "gram": "g", "grams": "g", "millilitre": "ml", "millilitres": "ml", "milliliter": "ml", "milliliters": "ml", "litre": "l", "litres": "l", "liter": "l", "liters": "l", "units": "unit"}


def quantities(text):
    return {(Decimal(amount.replace(",", "")), _UNITS.get(unit.lower(), unit.lower())) for amount, unit in _QUANTITY.findall(text)}


def _dose_bases(text):
    bases = set()
    for match in _BASIS.finditer(text):
        values = quantities(match.group())
        if values:
            bases.update(values)
        else:
            unit = "ml" if re.search(r"ml|millilit", match.group(), re.I) else "l"
            bases.add((Decimal(1), unit))
    for match in re.finditer(r"\d+(?:\.\d+)?\s*(?:ml|millilit(?:re|er)s?|l)\s+contains\b", text, re.I):
        bases.update(quantities(match.group()))
    return bases


def has_complete_strengths_and_forms(value):
    if not isinstance(value, str) or not _FORM.search(value):
        return False
    active = {(amount, unit) for amount, unit in quantities(value) if unit not in ("ml", "l")}
    if not active:
        return False  # A pack size is not an ingredient strength.
    return not _LIQUID.search(value) or "%" in {unit for _, unit in active} or bool(_BASIS.search(value))


def _supported(value, evidence):
    quote = evidence.get("original_text") or ""
    if not quote or not quantities(value).issubset(quantities(quote)) or not _dose_bases(value).issubset(_dose_bases(quote)):
        return False
    # Formatting words can be added, but ingredient/form names must come from the quote.
    words = set(re.findall(r"[^\W\d_]{3,}", value.casefold()))
    source_words = set(re.findall(r"[^\W\d_]{3,}", quote.casefold()))
    return not (words - source_words - set(_UNITS) - set(_UNITS.values()) - {"per", "each", "contains", "containing", "and", "with", "strength", "form", "dosage"})


def strength_form_proposal(fields, text):
    def candidates(keys):
        result = []
        for key in keys:
            raw = fields.get(key)
            if raw is None:
                raw = fields
                for part in key.split("."):
                    raw = raw.get(part) if isinstance(raw, dict) else None
            value = raw.get("value") if isinstance(raw, dict) else raw
            if not isinstance(value, str) or not value.strip():
                continue
            evidence = field_evidence(raw, text)
            if _supported(value, evidence):
                result.append((value.strip(), evidence))
        return result

    strengths = candidates(("profile.strength", "catalog.strength", "strength", "dosage_strength"))
    forms = candidates(("profile.dosageForm", "catalog.dosageForm", "dosage_form", "pharmaceutical_form", "profile.formulation"))
    canonical = candidates(("draft.strengthsAndForms",))
    required = max((quantities(value) for value, _ in strengths), key=len, default=set())
    for value, evidence in canonical:
        if has_complete_strengths_and_forms(value) and required.issubset(quantities(value)):
            return value, evidence
    for strength, strength_evidence in sorted(strengths, key=lambda item: len(quantities(item[0])), reverse=True):
        if has_complete_strengths_and_forms(strength):
            return strength, strength_evidence
        for form, form_evidence in forms:
            value = strength if _FORM.search(strength) else f"{form}; {strength}"
            if not has_complete_strengths_and_forms(value):
                continue
            evidence = dict(strength_evidence)
            evidence["original_text"] = "\n".join(dict.fromkeys((strength_evidence["original_text"], form_evidence["original_text"])))
            evidence["section_reference"] = "; ".join(dict.fromkeys(filter(None, (strength_evidence["section_reference"], form_evidence["section_reference"]))))
            if strength_evidence["page_number"] != form_evidence["page_number"]:
                evidence["page_number"] = None
            return value, evidence
    return None
