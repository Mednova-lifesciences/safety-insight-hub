from __future__ import annotations

from typing import Iterable

from .db import get_supabase_client


async def load_product_search_profile(product_id: str, organization_id: str) -> dict:
    db = get_supabase_client()
    products = await db.query(
        "pv_products",
        filters={"id": product_id, "organization_id": organization_id},
        select="id,data",
    )
    if not products:
        return {"productId": product_id, "profile": None, "identifiers": [], "version": None}

    product_data = products[0].get("data") or {}
    profiles = await db.query(
        "pv_product_search_profiles",
        filters={"product_id": product_id, "organization_id": organization_id, "status": "ACTIVE"},
        select="profile,version",
    )
    profile = profiles[0].get("profile") if profiles else None
    version = profiles[0].get("version") if profiles else None

    identifiers = await db.query(
        "pv_product_identifiers",
        filters={"product_id": product_id, "organization_id": organization_id, "active": True},
        select="identifier_type,value,jurisdiction,source,verification_status",
    )

    return {
        "productId": product_id,
        "catalog": product_data,
        "profile": profile,
        "identifiers": identifiers,
        "version": version,
    }


def _unique(values: Iterable[str | None]) -> list[str]:
    seen: set[str] = set()
    output: list[str] = []
    for value in values:
        if not value:
            continue
        cleaned = str(value).strip()
        key = cleaned.lower()
        if cleaned and key not in seen:
            seen.add(key)
            output.append(cleaned)
    return output


def classify_product_match(search_profile: dict, evidence: dict) -> dict:
    profile = search_profile.get("profile") or {}
    catalog = search_profile.get("catalog") or {}
    text = " ".join([
        str(evidence.get("title") or ""),
        str(evidence.get("abstract") or evidence.get("content") or ""),
        str(evidence.get("publisher") or ""),
    ]).lower()

    exact_terms = _unique([
        catalog.get("name"),
        profile.get("registeredName"),
        *(profile.get("brandNames") or []),
        *(profile.get("activeIngredients") or []),
        *(profile.get("combinationIngredients") or []),
    ])
    exact_hits = [term for term in exact_terms if term.lower() in text]
    model_terms = _unique([*(profile.get("modelNumbers") or []), *(profile.get("catalogueNumbers") or [])])
    model_hits = [term for term in model_terms if term.lower() in text]
    manufacturer = str(profile.get("manufacturer") or catalog.get("holder") or "").strip()

    if model_hits:
        return {"matchClass": "EXACT_PRODUCT", "confidence": 0.98, "reason": f"Exact device identifier matched: {', '.join(model_hits)}."}
    if exact_hits:
        exact_brand = catalog.get("name") or profile.get("registeredName")
        if exact_brand and str(exact_brand).lower() in text:
            return {"matchClass": "EXACT_PRODUCT", "confidence": 0.95, "reason": f"Exact registered or brand identity matched: {exact_brand}."}
        return {"matchClass": "STRONG_POTENTIAL", "confidence": 0.82, "reason": f"Active substance or related identity matched: {', '.join(exact_hits)}."}
    if manufacturer and manufacturer.lower() in text:
        return {"matchClass": "UNCERTAIN", "confidence": 0.55, "reason": f"Manufacturer matched, but no exact product or ingredient identity was identified: {manufacturer}."}
    if profile.get("deviceFamily") and str(profile.get("deviceFamily")).lower() in text:
        return {"matchClass": "RELATED_PRODUCT", "confidence": 0.65, "reason": f"Device-family context matched: {profile.get('deviceFamily')}."}
    return {"matchClass": "IRRELEVANT", "confidence": 0.20, "reason": "No registered product, active-substance, model or catalogue identity was identified in the record."}


def build_product_search_query(product_id: str, search_profile: dict, source: str) -> dict:
    catalog = search_profile.get("catalog") or {}
    profile = search_profile.get("profile") or {}
    identifiers = search_profile.get("identifiers") or []

    verified = [
        row for row in identifiers
        if str(row.get("verification_status", "SUGGESTED")).upper() == "VERIFIED"
    ]
    suggested = [
        row for row in identifiers
        if str(row.get("verification_status", "SUGGESTED")).upper() == "SUGGESTED"
    ]

    registered_name = profile.get("registeredName") or catalog.get("name") or ""
    brand_names = profile.get("brandNames") or []
    inn = profile.get("inn") or ""
    generic_name = profile.get("genericName") or ""
    active = profile.get("activeIngredients") or ([catalog.get("activeIngredient")] if catalog.get("activeIngredient") else [])
    salts = profile.get("saltForms") or []
    combinations = profile.get("combinationIngredients") or []
    synonyms = profile.get("synonyms") or []
    manufacturer = profile.get("manufacturer") or profile.get("marketingAuthorizationHolder") or catalog.get("holder") or ""

    exact = _unique([
        registered_name,
        catalog.get("name"),
        *brand_names,
        inn,
        generic_name,
        *active,
        *combinations,
    ])
    related = _unique([*exact, *salts, *synonyms, manufacturer])

    for row in verified:
        exact.append(row["value"])
    exact = _unique(exact)

    source_lower = source.lower()
    if source_lower in {"pubmed", "europepmc", "clinicaltrials", "clinicaltrials.gov"}:
        tier1 = exact
        tier2 = _unique([*salts, *combinations, *synonyms])
        tier3 = _unique([manufacturer])
        primary = tier1
    elif source_lower in {"openfda_device", "fda_maude", "device"}:
        device_names = _unique([
            profile.get("deviceName") or "",
            *brand_names,
            profile.get("deviceFamily") or "",
        ])
        model_numbers = profile.get("modelNumbers") or []
        catalogue_numbers = profile.get("catalogueNumbers") or []
        udis = profile.get("udidi") or profile.get("udiDi") or []
        identifiers_by_type = {
            str(row.get("identifier_type", "")).upper(): str(row.get("value", ""))
            for row in verified
        }
        model_numbers = _unique([*model_numbers, identifiers_by_type.get("MODEL_NUMBER", ""), identifiers_by_type.get("CATALOGUE_NUMBER", ""), identifiers_by_type.get("UDI-DI", "")])
        tier1 = _unique([*device_names, *model_numbers, *udis, *catalogue_numbers])
        tier2 = _unique([manufacturer, profile.get("deviceFamily") or ""])
        tier3 = _unique([profile.get("deviceCategory") or ""])
        primary = tier1
    else:
        tier1 = exact
        tier2 = related
        tier3 = _unique([manufacturer, profile.get("deviceFamily") or ""])
        primary = tier1

    all_suggested = _unique([row.get("value") for row in suggested])

    return {
        "productId": product_id,
        "profileVersion": search_profile.get("version"),
        "source": source,
        "tier1": tier1,
        "tier2": tier2,
        "tier3": tier3,
        "suggestedOnly": all_suggested,
        "verifiedIdentities": exact,
        "primaryTerms": primary,
        "searchTerms": _unique([*tier1, *tier2, *tier3]),
    }
