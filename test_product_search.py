from src.server.product_search import build_product_search_query, classify_product_match, product_ingredients


def pharma_profile():
    return {
        "productId": "drug-test-1",
        "catalog": {"name": "TestBrand", "activeIngredient": "TestIngredient", "holder": "Test Manufacturer", "strength": "10 mg"},
        "profile": {
            "registeredName": "TestBrand",
            "brandNames": ["TestBrand"],
            "inn": "TestIngredient",
            "genericName": "TestIngredient",
            "activeIngredients": ["TestIngredient"],
            "saltForms": ["TestIngredient Salt"],
            "combinationIngredients": [],
            "synonyms": ["TestIngredient Alternative"],
            "manufacturer": "Test Manufacturer",
            "marketingAuthorizationHolder": "Test Manufacturer",
        },
        "identifiers": [
            {"identifier_type": "BRAND", "value": "TestBrand", "verification_status": "VERIFIED"},
        ],
        "version": 3,
    }


def test_pharmaceutical_query_contains_profile_identity():
    plan = build_product_search_query("drug-test-1", pharma_profile(), "pubmed")
    assert "TestBrand" in plan["tier1"]
    assert "TestIngredient" in plan["tier1"]
    assert "TestIngredient Salt" in plan["tier2"]


def test_device_query_contains_model_and_catalogue_not_pharmaceutical_fields():
    profile = {
        "productId": "device-test-1",
        "catalog": {"name": "Test Ventilator"},
        "profile": {
            "deviceName": "Test Ventilator",
            "brandNames": ["TestVent"],
            "manufacturer": "Test Device Manufacturer",
            "deviceFamily": "Ventilator family",
            "deviceCategory": "Mechanical ventilator",
            "modelNumbers": ["TV-100"],
            "catalogueNumbers": ["CAT-55"],
            "udidi": ["UDI-123"],
        },
        "identifiers": [],
        "version": 1,
    }
    plan = build_product_search_query("device-test-1", profile, "openfda_device")
    assert "TV-100" in plan["tier1"]
    assert "CAT-55" in plan["tier1"]
    assert "UDI-123" in plan["tier1"]


def test_exact_product_match_and_manufacturer_uncertainty():
    profile = pharma_profile()
    exact = classify_product_match(profile, {"title": "TestBrand 10 mg safety study", "abstract": "TestBrand (testingredient)", "publisher": "Journal"})
    assert exact["matchClass"] == "EXACT_PRODUCT"

    # Another medicine can carry the same brand name, so the name alone is not exact.
    name_only = classify_product_match(profile, {"title": "TestBrand 10 mg safety study", "publisher": "Journal"})
    assert name_only["matchClass"] == "RELATED_PRODUCT"

    uncertain = classify_product_match(profile, {"title": "Safety notice from Test Manufacturer", "abstract": "Manufacturer-wide guidance", "publisher": "Manufacturer"})
    assert uncertain["matchClass"] == "UNCERTAIN"


def test_ngc_short_acronym_and_industrial_chemical_are_not_product_evidence():
    profile = {
        "catalog": {"name": "NGC Expectorant 100ML", "activeIngredient": "Diphenhydramine hydrochloride; Ammonium chloride"},
        "profile": {"brandNames": ["NGC"], "activeIngredients": ["Diphenhydramine hydrochloride", "Ammonium chloride"]},
    }
    unrelated = classify_product_match(profile, {"title": "NGC nanofibers", "source_type": "SCIENTIFIC_LITERATURE"})
    assert unrelated["matchClass"] == "IRRELEVANT"
    industrial = classify_product_match(profile, {"title": "Ammonium chloride surfactants for dust control", "source_type": "SCIENTIFIC_LITERATURE"})
    assert industrial["matchClass"] == "IRRELEVANT"
    clinical = classify_product_match(profile, {"title": "Diphenhydramine overdose in patients", "source_type": "SCIENTIFIC_LITERATURE"})
    assert clinical["matchClass"] == "STRONG_POTENTIAL"
    assert clinical["matchedIdentifier"] == "Diphenhydramine"
    device = classify_product_match(profile, {"title": "NGC Expectorant 100ML", "source_name": "FDA MAUDE"})
    assert device["matchClass"] == "IRRELEVANT"

def test_modified_ammonium_compound_and_incidental_ingredient():
    profile = {"catalog": {"name": "NGC Expectorant", "activeIngredient": "Diphenhydramine hydrochloride; Ammonium chloride"}}
    def classify(title, abstract=""):
        return classify_product_match(profile, {"title": title, "abstract": abstract, "source_type": "SCIENTIFIC_LITERATURE"})["matchClass"]
    assert classify("Quaternary triethanol ammonium chloride anionite", "Drug removal from water") == "IRRELEVANT"
    assert classify("Metoclopramide-associated acute torticollis", "Patients were treated with diphenhydramine") == "UNCERTAIN"
    assert classify("Severe toxicity in single-xenobiotic overdose", "Diphenhydramine overdose cases") == "STRONG_POTENTIAL"


def test_live_sygen_search_distinguishes_veterinary_route_and_nonclinical_context():
    profile = {"catalog": {"name": "NGC Expectorant", "route": "Oral", "activeIngredient": "Diphenhydramine hydrochloride; Ammonium chloride"}}
    def classify(title, abstract=""):
        return classify_product_match(profile, {"title": title, "abstract": abstract, "source_type": "SCIENTIFIC_LITERATURE"})
    horse = classify("Zuclopenthixol decanoate toxicity in an 8-month-old colt", "Diphenhydramine was used as treatment")
    assert horse["matchClass"] == "UNCERTAIN"
    topical = classify("Topical antihistaminic activity of diphenhydramine", "Clinical skin treatment")
    assert topical["matchClass"] == "RELATED_PRODUCT"
    assert "different administration route" in topical["reason"]
    nonclinical = classify("Ammonium chloride reduces excitatory transmission in mouse slice cultures", "Pharmacological safety investigation")
    assert nonclinical["matchClass"] == "RELATED_PRODUCT"
    assert classify("Diphenhydramine overdose in patients")["matchClass"] == "STRONG_POTENTIAL"
    topical_product = {"catalog": {**profile["catalog"], "route": "Topical"}}
    assert classify_product_match(topical_product, {"title": "Topical diphenhydramine safety in patients", "source_type": "SCIENTIFIC_LITERATURE"})["matchClass"] == "STRONG_POTENTIAL"


def _literature(profile, title, abstract="", source_type="SCIENTIFIC_LITERATURE"):
    return classify_product_match(profile, {"title": title, "abstract": abstract, "source_type": source_type})["matchClass"]


def test_a_salt_name_alone_never_matches_another_medicine():
    profile = {
        "catalog": {"name": "Zentacor", "activeIngredient": "Cetirizine hydrochloride"},
        "profile": {"activeIngredients": ["Cetirizine hydrochloride"], "saltForms": ["Hydrochloride"]},
    }
    assert "Hydrochloride" not in product_ingredients(profile)
    assert _literature(profile, "FDA drug recall: Verapamil Hydrochloride Injection", source_type="RECALL_FSN") == "IRRELEVANT"
    assert _literature(profile, "Mitoxantrone hydrochloride injection in gastric cancer patients") == "IRRELEVANT"
    assert _literature(profile, "Cetirizine-induced dystonia in patients") == "STRONG_POTENTIAL"


def test_salts_and_international_names_are_searched_by_substance():
    def names(ingredient):
        return [term.lower() for term in product_ingredients({"catalog": {"activeIngredient": ingredient}})]
    assert "amlodipine" in names("Amlodipine besylate")
    assert "dexamethasone" in names("Dexamethasone sodium phosphate")
    assert "acetaminophen" in names("Paracetamol")
    assert names("Sodium citrate") == ["sodium citrate"]
    assert names("Ammonium chloride") == ["ammonium chloride"]


def test_an_ordinary_word_brand_needs_its_substance():
    profile = {"catalog": {"name": "Relief", "activeIngredient": "Ibuprofen"}}
    assert _literature(profile, "Capsaicin patch for pain", "Patients reported relief.") == "IRRELEVANT"
    assert _literature(profile, "Acupuncture for Pain Relief") == "RELATED_PRODUCT"
    assert _literature(profile, "Relief (ibuprofen) and renal failure in patients") == "EXACT_PRODUCT"
    assert _literature(profile, "Ibuprofen for back pain", "Patients reported relief.") == "STRONG_POTENTIAL"


def test_laboratory_and_animal_studies_are_not_strong_matches():
    profile = {"catalog": {"name": "Glucomet", "activeIngredient": "Metformin hydrochloride"}}
    abstract = "Drug treatment"
    assert _literature(profile, "Simultaneous estimation of metformin in tablet dosage form", abstract) == "RELATED_PRODUCT"
    assert _literature(profile, "Effects of metformin on zebrafish", abstract) == "RELATED_PRODUCT"
    assert _literature(profile, "Metformin in dogs after surgery", abstract) == "UNCERTAIN"
    # Quality defects matter to safety even when the method is chromatography.
    assert _literature(profile, "LC-MS determination of NDMA impurity in metformin", abstract) == "STRONG_POTENTIAL"
    assert _literature(profile, "Bioequivalence of two metformin formulations", abstract) == "STRONG_POTENTIAL"
