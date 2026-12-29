from __future__ import annotations

from typing import Iterable
import re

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


def is_device_profile(search_profile: dict) -> bool:
    profile = search_profile.get("profile") or {}
    catalog = search_profile.get("catalog") or {}
    product_type = str(profile.get("productType") or catalog.get("productType") or catalog.get("category") or "").lower()
    return "device" in product_type or bool(
        profile.get("deviceName") or profile.get("deviceFamily") or profile.get("deviceCategory")
        or profile.get("modelNumbers") or profile.get("udidi") or profile.get("udiDi")
    )


# Salt and ester names. Alone they name no medicine: "Hydrochloride" matches
# hundreds of unrelated drugs, so they are never searched or matched alone.
_SALT_SUFFIXES = (
    "hydrochloride", "dihydrochloride", "hydrobromide", "besylate", "besilate", "mesylate",
    "mesilate", "tosylate", "maleate", "fumarate", "tartrate", "bitartrate", "succinate",
    "phosphate", "diphosphate", "sulfate", "sulphate", "acetate", "citrate", "nitrate",
    "gluconate", "lactate", "stearate", "sodium", "disodium", "potassium", "calcium",
    "magnesium", "monohydrate", "dihydrate", "trihydrate", "hcl",
)
_NOT_AN_IDENTITY = {
    *_SALT_SUFFIXES, "chloride", "bromide", "iodide", "carbonate", "bicarbonate", "oxide",
    "hydroxide", "ammonium", "aluminium", "aluminum", "ferrous", "ferric", "zinc", "lithium",
    "anhydrous", "hemihydrate", "salt", "base", "acid", "none", "not stated", "not applicable",
}
_SALT_ENDING = re.compile(r"\s+(?:" + "|".join(_SALT_SUFFIXES) + r")$", re.I)

# The same substance under its international and its United States name.
_NAME_PAIRS = (
    ("paracetamol", "acetaminophen"), ("salbutamol", "albuterol"),
    ("adrenaline", "epinephrine"), ("noradrenaline", "norepinephrine"),
    ("isoprenaline", "isoproterenol"), ("glibenclamide", "glyburide"),
    ("pethidine", "meperidine"), ("rifampicin", "rifampin"), ("aciclovir", "acyclovir"),
    ("ciclosporin", "cyclosporine"), ("chlorphenamine", "chlorpheniramine"),
    ("furosemide", "frusemide"), ("amoxicillin", "amoxycillin"),
)
_OTHER_NAME = {**dict(_NAME_PAIRS), **{b: a for a, b in _NAME_PAIRS}}


def qualified_search_terms(values: Iterable[str | None]) -> list[str]:
    # Bare short brand acronyms match unrelated scientific/device vocabulary.
    return [
        term for term in _unique(values)
        if len(re.sub(r"[^a-zA-Z0-9]", "", term)) >= 4 and term.lower() not in _NOT_AN_IDENTITY
    ]


def with_base_substances(values: Iterable[str | None]) -> list[str]:
    """Adds each substance without its salt ("Amlodipine besylate" -> "Amlodipine")
    and its other accepted name ("Paracetamol" -> "acetaminophen")."""
    output: list[str] = []
    for term in _unique(values):
        output.append(term)
        base = term
        while _SALT_ENDING.search(base):
            base = _SALT_ENDING.sub("", base).strip()
            if base.lower() not in _NOT_AN_IDENTITY:
                output.append(base)
        other = _OTHER_NAME.get(base.lower())
        if other:
            output.append(other)
    return _unique(output)


def product_ingredients(search_profile: dict) -> list[str]:
    """Every name the product's active substances are searched and matched by."""
    profile = search_profile.get("profile") or {}
    catalog = search_profile.get("catalog") or {}
    return qualified_search_terms(with_base_substances([
        profile.get("inn"), profile.get("genericName"),
        *(profile.get("activeIngredients") or []),
        *(profile.get("combinationIngredients") or []),
        *(profile.get("saltForms") or []),
        *(profile.get("synonyms") or []),
        *re.split(r"[;,]+", str(catalog.get("activeIngredient") or "")),
    ]))


def product_brands(search_profile: dict) -> list[str]:
    profile = search_profile.get("profile") or {}
    catalog = search_profile.get("catalog") or {}
    return qualified_search_terms([
        catalog.get("name"), profile.get("registeredName"), *(profile.get("brandNames") or []),
    ])


def _identity_hit(term: str, text: str) -> bool:
    return bool(re.search(r"(?<!\w)" + re.escape(term.lower()) + r"(?!\w)", text))


def _brand_hit(term: str, text: str) -> bool:
    """A brand is written with a capital, so "pain relief" is not the brand "Relief"."""
    return any(
        match.group(0) == term or not match.group(0)[0].islower()
        for match in re.finditer(r"(?<!\w)" + re.escape(term) + r"(?!\w)", text, re.I)
    )


# Title-only screens. Laboratory, manufacturing and animal work about the right
# substance stays visible but is not presented as a strong clinical match.
_LABORATORY = re.compile(
    r"\b(spectro\w+|\w*chromatograph\w*|u?hplc|lc-ms\w*|ftir|simultaneous (?:estimation|determination|quantification|analysis)"
    r"|formulation|quality[- ]by[- ]design|process parameters|compression properties|eutectic|dosage form"
    r"|machine learning model\w*|orally disintegrating|\w*nanoparticles?|niosom\w*|cubosom\w*|\w*gels?|synthesis|isolate)\b", re.I)
_LABORATORY_BUT_RELEVANT = re.compile(
    r"\b(impurit\w*|\w*nitroso\w*|nitrosamine\w*|ndma|genotoxic|carcinogen\w*|contaminat\w*|substandard|falsified|counterfeit"
    r"|adverse|toxicit\w*|poison\w*|safety|bioequivalence|pharmacokinetic\w*|patients?|volunteers|participants|clinical)\b", re.I)
_NONCLINICAL = re.compile(
    r"\b(rats?|mice|mouse|murine|zebrafish|beagle|porcine|slice cultures|in[ -]vitro|cell lines?"
    r"|(?:cancer|carcinoma|melanoma|tumou?r|hepg2|hela|cardiac) cells)\b", re.I)
_VETERINARY = re.compile(
    r"\b(veterinary|equine|horses?|colt|foal|feline|cats|canine|dogs?|bovine|cattle|calves|sows?|pigs|piglets|swine"
    r"|poultry|broilers?|chickens|sheep|goats|feed additive)\b", re.I)


def classify_product_match(search_profile: dict, evidence: dict) -> dict:
    profile = search_profile.get("profile") or {}
    catalog = search_profile.get("catalog") or {}
    text = " ".join(str(evidence.get(field) or "") for field in ("title", "abstract", "content")).lower()
    device = is_device_profile(search_profile)
    raw_text = " ".join(str(evidence.get(field) or "") for field in ("title", "abstract", "content"))
    brands = product_brands(search_profile)
    ingredients = product_ingredients(search_profile)
    models = qualified_search_terms([*(profile.get("modelNumbers") or []), *(profile.get("catalogueNumbers") or [])])
    verified = qualified_search_terms([
        row.get("value") for row in search_profile.get("identifiers") or []
        if row.get("verification_status") == "VERIFIED"
        and row.get("identifier_type") not in {"MANUFACTURER", "MAH"}
    ])
    def result(kind: str, confidence: float, reason: str, identifier: str | None = None) -> dict:
        return {"matchClass": kind, "confidence": confidence, "reason": reason, "matchedIdentifier": identifier}
    if not device and "maude" in str(evidence.get("source_name") or "").lower():
        return result("IRRELEVANT", 0.0, "Device reports are not applicable to this medicinal product.")
    names = {term.lower() for term in [*brands, *ingredients]}
    for term in [*models, *[term for term in verified if term.lower() not in names]]:
        if _identity_hit(term, text):
            return result("EXACT_PRODUCT", 0.95, f"Verified product identity matched: {term}.", term)
    hits = [term for term in ingredients if _identity_hit(term, text)]
    brand = next((term for term in brands if _brand_hit(term, raw_text)), None)
    if brand and (device or (hits and brand.lower() not in {term.lower() for term in ingredients})):
        return result("EXACT_PRODUCT", 0.95, f"Verified product identity matched: {brand}.", brand)
    if brand and not hits:
        # The same brand name can belong to another medicine, or be an ordinary word.
        return result("RELATED_PRODUCT", 0.6, (
            f"The name {brand} appears, but the active substance does not; it may be a different product."
            if ingredients else
            f"The name {brand} appears, but no active substance is recorded for this drug, so the match cannot be confirmed."
        ), brand)
    if hits:
        # A chemical name alone is not evidence about human medicines. Preserve
        # potentially relevant pharmacological/toxicological literature for review.
        scientific = evidence.get("source_type") == "SCIENTIFIC_LITERATURE"
        clinical = re.search(r"\b(patient|patients|clinical|trial|human|humans|drug|medication|medicine|pharmacolog\w*|toxicit\w*|toxicolog\w*|overdose|poison\w*|adverse|treatment|therap\w*|dose|dosing|safety|efficacy|oral|antihistamine|cough|exposure)\b", text)
        industrial = re.search(r"\b(surfactant|surfactants|cataly\w*|polymer\w*|soil|wastewater|demulsif\w*|nanofiber\w*|hydrogel\w*|fabrication|electrolyte|concrete|fertiliz\w*|industrial|quantum|corrosion|mineral|dust|hydrogen evolution)\b", text)
        title = str(evidence.get("title") or "").lower()
        modified_compound = re.search(r"\b(?:quaternary|didecyl|dimethyl|trimethyl|triethanol|quaterniz\w*|benzalkonium)[^.;]{0,90}\bammonium chloride\b|\bammonium chloride\b[^.;]{0,60}\b(?:anionite|ion exchange resin)\b", title)
        safety_topic = re.search(r"\b(overdose|toxic\w*|poison\w*|antihistamin\w*|adverse|misuse|drug safety|drug utilization|drug utilisation|pharmacovigilance)\b", title)
        if scientific and modified_compound and all("ammonium chloride" in hit.lower() for hit in hits):
            return result("IRRELEVANT", 0.15, "Different chemical compound, not the medicinal ingredient.", hits[0])
        if scientific and not any(_identity_hit(term, title) for term in hits) and not safety_topic:
            return result("UNCERTAIN", 0.5, "Ingredient mentioned outside the title; substantive relevance requires manual review.", hits[0])
        if scientific and industrial and not re.search(r"\b(patient|patients|clinical trial|human subjects|drug safety|adverse reaction|poisoning|occupational exposure|toxicity in humans)\b", text):
            return result("IRRELEVANT", 0.15, "Chemical name only in a non-medicinal technical context.", hits[0])
        if scientific and not clinical:
            return result("UNCERTAIN", 0.5, "Ingredient found without a clear clinical or toxicological context.", hits[0])
        if scientific and _VETERINARY.search(title):
            return result("UNCERTAIN", 0.4, "Veterinary report; relevance to this human medicinal product has not been established.", hits[0])
        route = str(profile.get("route") or catalog.get("route") or "").lower()
        oral_product = "oral" in route or (not route and re.search(r"\bsyrup\b", str(catalog.get("name") or "").lower()))
        if scientific and oral_product and re.search(r"\b(topical|percutaneous|dermal|transdermal|ophthalmic|skin accumulation)\b", title):
            return result("RELATED_PRODUCT", 0.6, "Ingredient matched in a different administration route; contextual evidence, not direct evidence for this oral product.", hits[0])
        if scientific and _NONCLINICAL.search(title):
            return result("RELATED_PRODUCT", 0.6, "Nonclinical ingredient evidence; assess applicability before drawing conclusions about human product risk.", hits[0])
        if scientific and _LABORATORY.search(title) and not _LABORATORY_BUT_RELEVANT.search(title):
            return result("RELATED_PRODUCT", 0.6, "Laboratory or manufacturing study of the ingredient; contextual evidence, not clinical safety evidence.", hits[0])
        return result("STRONG_POTENTIAL", 0.82, f"Active substance matched: {', '.join(hits)}. Requires clinical review.", hits[0])
    manufacturer = str(profile.get("manufacturer") or catalog.get("holder") or "").strip()
    if manufacturer and _identity_hit(manufacturer, text):
        return result("UNCERTAIN", 0.55, "Manufacturer only; product identity not established.", manufacturer)
    family = str(profile.get("deviceFamily") or "").strip()
    if device and family and _identity_hit(family, text):
        return result("RELATED_PRODUCT", 0.65, "Device-family context matched.", family)
    return result("IRRELEVANT", 0.2, "No product or active-substance identity established.")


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
    active = profile.get("activeIngredients") or re.split(r"[;,]+", str(catalog.get("activeIngredient") or ""))
    active = with_base_substances(active)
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
