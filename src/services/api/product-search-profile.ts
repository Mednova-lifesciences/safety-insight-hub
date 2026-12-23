import { supabase } from "@/integrations/supabase/client";
import { currentActor, newId, recordAudit, toJson } from "./db";

export type ProductType = "PHARMACEUTICAL" | "MEDICAL_DEVICE";
export type IdentifierVerificationStatus = "VERIFIED" | "SUGGESTED" | "REJECTED";

export interface ProductSearchProfile {
  productId: string;
  productType: ProductType;
  brandNames: string[];
  registeredName: string;
  genericName: string;
  inn: string;
  activeIngredients: string[];
  combinationIngredients: string[];
  saltForms: string[];
  synonyms: string[];
  previousNames: string[];
  manufacturer: string;
  legalManufacturer: string;
  marketingAuthorizationHolder: string;
  distributors: string[];
  dosageForm: string;
  strength: string;
  route: string;
  formulation: string;
  deviceName: string;
  deviceFamily: string;
  deviceCategory: string;
  deviceDescription: string;
  modelNumbers: string[];
  catalogueNumbers: string[];
  referenceNumbers: string[];
  udidi: string[];
  basicUdiDi: string[];
  productCodes: string[];
  gmdnCodes: string[];
  emdnCodes: string[];
  deviceClassification: string;
  regulatoryJurisdiction: string;
  registrationNumbers: string[];
  missingInformation: string[];
}

export interface ProductIdentifier {
  id: string;
  productId: string;
  identifierType: string;
  value: string;
  jurisdiction?: string | null;
  source?: string | null;
  verificationStatus: IdentifierVerificationStatus;
  active: boolean;
  addedBy?: string | null;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
}

export function emptyProductSearchProfile(productId: string): ProductSearchProfile {
  return {
    productId,
    productType: "PHARMACEUTICAL",
    brandNames: [], registeredName: "", genericName: "", inn: "",
    activeIngredients: [], combinationIngredients: [], saltForms: [], synonyms: [], previousNames: [],
    manufacturer: "", legalManufacturer: "", marketingAuthorizationHolder: "",
    distributors: [], dosageForm: "", strength: "", route: "", formulation: "",
    deviceName: "", deviceFamily: "", deviceCategory: "", deviceDescription: "",
    modelNumbers: [], catalogueNumbers: [], referenceNumbers: [], udidi: [], basicUdiDi: [],
    productCodes: [], gmdnCodes: [], emdnCodes: [], deviceClassification: "",
    regulatoryJurisdiction: "", registrationNumbers: [], missingInformation: [],
  };
}

function changedProfileFields(before: ProductSearchProfile | null, after: ProductSearchProfile): Array<{ fieldName: string; previousValue: unknown; newValue: unknown }> {
  if (!before) {
    return Object.keys(after).filter((key) => key !== "productId").map((fieldName) => ({
      fieldName,
      previousValue: null,
      newValue: (after as unknown as Record<string, unknown>)[fieldName],
    })).filter((entry) => entry.newValue !== null && entry.newValue !== "" && !(Array.isArray(entry.newValue) && entry.newValue.length === 0));
  }
  const beforeRecord = before as unknown as Record<string, unknown>;
  const afterRecord = after as unknown as Record<string, unknown>;
  return Object.keys(afterRecord).filter((key) => key !== "productId").filter((fieldName) => {
    const previous = beforeRecord[fieldName];
    const next = afterRecord[fieldName];
    return JSON.stringify(previous) !== JSON.stringify(next);
  }).map((fieldName) => ({
    fieldName,
    previousValue: beforeRecord[fieldName] ?? null,
    newValue: afterRecord[fieldName] ?? null,
  }));
}

async function recordProfileFieldAudits(productId: string, profileVersion: number, changes: Array<{ fieldName: string; previousValue: unknown; newValue: unknown }>, actorName: string, action: "CREATED" | "UPDATED"): Promise<void> {
  const organizationId = await readOrganizationId(productId);
  for (const change of changes) {
    const { error } = await supabase.from("pv_product_profile_field_audit").insert({
      id: newId("psfa"),
      organization_id: organizationId,
      product_id: productId,
      profile_version: profileVersion,
      field_name: change.fieldName,
      action,
      previous_value: toJson(change.previousValue),
      new_value: toJson(change.newValue),
      actor: actorName,
    });
    if (error) throw new Error(error.message);
  }
}

async function readOrganizationId(productId: string): Promise<string> {
  const { data, error } = await supabase
    .from("pv_products")
    .select("organization_id")
    .eq("id", productId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.organization_id) throw new Error("The product organization could not be determined.");
  return data.organization_id;
}

async function readProfile(productId: string): Promise<{ profile: ProductSearchProfile; version: number } | null> {
  const { data, error } = await supabase
    .from("pv_product_search_profiles")
    .select("profile,version")
    .eq("product_id", productId)
    .eq("status", "ACTIVE")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return { profile: data.profile as unknown as ProductSearchProfile, version: data.version as number };
}

export const productSearchProfiles = {
  get: async (productId: string): Promise<ProductSearchProfile> => {
    const found = await readProfile(productId);
    return found?.profile ?? emptyProductSearchProfile(productId);
  },

  save: async (profile: ProductSearchProfile, reason = "Product search profile updated"): Promise<{ profile: ProductSearchProfile; version: number }> => {
    const actor = currentActor();
    const existing = await readProfile(profile.productId);
    const organizationId = await readOrganizationId(profile.productId);
    const version = (existing?.version ?? 0) + 1;
    const missingInformation = profile.productType === "MEDICAL_DEVICE"
      ? [
          ...(!profile.deviceName ? ["Registered device name"] : []),
          ...(!profile.manufacturer ? ["Manufacturer"] : []),
          ...(profile.modelNumbers.length === 0 && profile.catalogueNumbers.length === 0 && profile.udidi.length === 0 ? ["Model, catalogue or UDI identifier"] : []),
        ]
      : [
          ...(!profile.registeredName ? ["Registered product name"] : []),
          ...(profile.activeIngredients.length === 0 && !profile.inn ? ["INN or active ingredient"] : []),
          ...(!profile.manufacturer ? ["Manufacturer"] : []),
          ...(!profile.dosageForm ? ["Dosage form"] : []),
        ];
    profile = { ...profile, missingInformation };
    const now = new Date().toISOString();

    if (existing) {
      const { error } = await supabase
        .from("pv_product_search_profiles")
        .update({
          profile: toJson(profile),
          product_type: profile.productType,
          version,
          missing_required_information: profile.missingInformation,
          updated_at: now,
        })
        .eq("product_id", profile.productId)
        .eq("status", "ACTIVE");
      if (error) throw new Error(error.message);
    } else {
      const id = newId("psp");
      const { error } = await supabase.from("pv_product_search_profiles").insert({
        id,
        organization_id: organizationId,
        product_id: profile.productId,
        product_type: profile.productType,
        profile: toJson(profile),
        version,
        status: "ACTIVE",
        missing_required_information: profile.missingInformation,
        created_by: actor.name,
      });
      if (error) throw new Error(error.message);
    }

    const { error: versionError } = await supabase.from("pv_product_profile_versions").insert({
      id: newId("pspv"),
      organization_id: organizationId,
      product_id: profile.productId,
      profile_version: version,
      snapshot: toJson(profile),
      reason,
      created_by: actor.name,
    });
    if (versionError) throw new Error(versionError.message);

    await recordProfileFieldAudits(profile.productId, version, changedProfileFields(existing?.profile ?? null, profile), actor.name, existing ? "UPDATED" : "CREATED");

    await recordAudit({
      action: "PRODUCT_SEARCH_PROFILE_UPDATED",
      entity: "ProductSearchProfile",
      entityId: profile.productId,
      previousValue: existing ? `Version ${existing.version}` : null,
      newValue: `Version ${version}`,
      reason,
    });
    return { profile, version };
  },

  listIdentifiers: async (productId: string): Promise<ProductIdentifier[]> => {
    const { data, error } = await supabase
      .from("pv_product_identifiers")
      .select("id,product_id,identifier_type,value,jurisdiction,source,verification_status,active,added_by,verified_by,verified_at")
      .eq("product_id", productId)
      .order("identifier_type");
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
      id: row.id,
      productId: row.product_id,
      identifierType: row.identifier_type,
      value: row.value,
      jurisdiction: row.jurisdiction,
      source: row.source,
      verificationStatus: row.verification_status as IdentifierVerificationStatus,
      active: row.active,
      addedBy: row.added_by,
      verifiedBy: row.verified_by,
      verifiedAt: row.verified_at,
    }));
  },

  upsertIdentifier: async (input: Omit<ProductIdentifier, "id"> & { id?: string }): Promise<ProductIdentifier> => {
    const actor = currentActor();
    const id = input.id?.trim() ? input.id : newId("pid");
    let before: ProductIdentifier | null = null;
    if (input.id?.trim()) {
      const { data: existingRow } = await supabase
        .from("pv_product_identifiers")
        .select("id,product_id,identifier_type,value,jurisdiction,source,verification_status,active,added_by,verified_by,verified_at")
        .eq("id", input.id)
        .maybeSingle();
      if (existingRow) {
        before = {
          id: existingRow.id,
          productId: existingRow.product_id,
          identifierType: existingRow.identifier_type,
          value: existingRow.value,
          jurisdiction: existingRow.jurisdiction,
          source: existingRow.source,
          verificationStatus: existingRow.verification_status as IdentifierVerificationStatus,
          active: existingRow.active,
          addedBy: existingRow.added_by,
          verifiedBy: existingRow.verified_by,
          verifiedAt: existingRow.verified_at,
        };
      }
    }
    const organizationId = await readOrganizationId(input.productId);
    const row = {
      id,
      organization_id: organizationId,
      product_id: input.productId,
      identifier_type: input.identifierType,
      value: input.value.trim(),
      jurisdiction: input.jurisdiction ?? null,
      source: input.source ?? null,
      verification_status: input.verificationStatus,
      active: input.active,
      added_by: input.addedBy ?? actor.name,
      verified_by: input.verificationStatus === "VERIFIED" ? actor.name : null,
      verified_at: input.verificationStatus === "VERIFIED" ? new Date().toISOString() : null,
    };
    const { error } = await supabase.from("pv_product_identifiers").upsert(row, { onConflict: "id" });
    if (error) throw new Error(error.message);
    const action = !before
      ? "CREATED"
      : !input.active && before.active
        ? "REMOVED"
        : input.verificationStatus === "VERIFIED" && before.verificationStatus !== "VERIFIED"
          ? "VERIFIED"
          : input.verificationStatus === "REJECTED" && before.verificationStatus !== "REJECTED"
            ? "REJECTED"
            : "UPDATED";
    const { error: auditError } = await supabase.from("pv_product_profile_field_audit").insert({
      id: newId("psfa"),
      organization_id: organizationId,
      product_id: input.productId,
      field_name: `identifier.${input.identifierType.toLowerCase()}`,
      identifier_id: id,
      action,
      previous_value: toJson(before),
      new_value: toJson({ ...input, id }),
      actor: actor.name,
    });
    if (auditError) throw new Error(auditError.message);

    await recordAudit({
      action: "PRODUCT_IDENTIFIER_UPDATED",
      entity: "ProductIdentifier",
      entityId: id,
      newValue: `${input.identifierType}: ${input.value} (${input.verificationStatus})`,
      reason: "Product search identity maintained",
    });
    return { ...input, id, addedBy: row.added_by, verifiedBy: row.verified_by, verifiedAt: row.verified_at };
  },
};
