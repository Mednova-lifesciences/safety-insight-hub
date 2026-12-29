import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { newId, recordAudit, toJson } from "./db";
import { fetchAllPages } from "./pagination";

export interface CatalogDrug {
  id: string;
  name: string;
  activeIngredient?: string | undefined;
  strength?: string | undefined;
  doseUnit?: string | undefined;
  route?: string | undefined;
  packSize?: string | undefined;
  dosageForm?: string | undefined;
  manufacturer?: string | undefined;
  /** Marketing authorisation holder — whoever holds the NAFDAC registration. */
  holder?: string | undefined;
  /** The organisation itself holds the registration (e.g. a private label). */
  ownBrand?: boolean | undefined;
  /** PSUR schedule, for own-brand products. */
  psur?: PsurSchedule | undefined;
  nafdacRegistrationNumber?: string | undefined;
  sourceReportedStatus?: string | undefined;
  approvalDate?: string | undefined;
  expiryDate?: string | undefined;
  sourceUrl?: string | undefined;
  /** Presentation-only provenance for schedules supplied by the Oxus demo overlay. */
  psurScheduleSource?: "EXISTING_DRAFT" | "ILLUSTRATIVE" | undefined;
}

export interface PsurSchedule {
  /** International birth date (YYYY-MM-DD). */
  ibd?: string | undefined;
  /** Why the IBD is unavailable, e.g. the source report records it as NIL. */
  ibdUnavailableReason?: string | undefined;
  /** Reporting interval in months: 6, 12, 36 or 60. */
  intervalMonths?: number | undefined;
  /** Data lock point of the last PSUR submitted (YYYY-MM-DD). */
  lastDlp?: string | undefined;
  /** When that PSUR was submitted, if recorded. */
  lastSubmittedOn?: string | undefined;
  /** Initial reporting period when neither an IBD nor a previous DLP is available. */
  manualPeriod?: { startDate: string; dlp: string; rationale: string } | undefined;
}

export interface CatalogDrugInput {
  name: string;
  activeIngredient?: string | undefined;
  strength?: string | undefined;
  doseUnit?: string | undefined;
  route?: string | undefined;
  packSize?: string | undefined;
  dosageForm?: string | undefined;
  manufacturer?: string | undefined;
  nafdacRegistrationNumber?: string | undefined;
  approvalDate?: string | undefined;
  expiryDate?: string | undefined;
  holder?: string | undefined;
  ownBrand?: boolean | undefined;
  psur?: PsurSchedule | undefined;
}

const same = (a: string | undefined, b: string | undefined) => {
  const clean = (v: string | undefined) => (v ?? "").toLowerCase().replace(/\s+/g, "");
  // A detail one entry leaves out cannot tell the two drugs apart.
  return !clean(a) || !clean(b) || clean(a) === clean(b);
};

/** The catalog entry `input` repeats: same name, with no different strength
 *  or dosage form. Amoxil 250 mg and Amoxil 500 mg are separate drugs. */
export function findDuplicateDrug<T extends Pick<CatalogDrug, "id" | "name" | "strength" | "dosageForm">>(
  catalog: T[],
  input: Pick<CatalogDrugInput, "name" | "strength" | "dosageForm">,
  ownId?: string,
): T | undefined {
  return catalog.find(
    (d) =>
      d.id !== ownId &&
      !!d.name.trim() &&
      !!input.name.trim() &&
      same(d.name, input.name) &&
      same(d.strength, input.strength) &&
      same(d.dosageForm, input.dosageForm),
  );
}

async function refuseDuplicate(
  input: Pick<CatalogDrugInput, "name" | "strength" | "dosageForm">,
  ownId?: string,
) {
  const match = findDuplicateDrug(await products.list(), input, ownId);
  if (match)
    throw new Error(
      `${[match.name, match.strength, match.dosageForm].filter(Boolean).join(" ")} is already in the catalog. Edit that entry, or enter a different strength or dosage form.`,
    );
}

function describeHolder(d: {
  name: string;
  holder?: string | undefined;
  ownBrand?: boolean | undefined;
}) {
  return `${d.name} — ${d.ownBrand ? "own brand" : d.holder ? `holder ${d.holder}` : "holder not recorded"}`;
}

function fromRow(row: { id: string; data: unknown }): CatalogDrug {
  return { id: row.id, ...(row.data as Omit<CatalogDrug, "id">) };
}

/** The manager's own drug catalog — org isolation is enforced entirely by
 *  `pv_products` RLS (see 012_org_codes_and_public_intake.sql), so these
 *  calls never filter by organization_id themselves. */
export const products = {
  list: async (): Promise<CatalogDrug[]> => {
    const rows = await fetchAllPages((from, to) =>
      supabase.from("pv_products").select("id,data").order("id").range(from, to),
    );
    return rows.map(fromRow).sort((a, b) => a.name.localeCompare(b.name));
  },

  create: async (input: CatalogDrugInput): Promise<CatalogDrug> => {
    await refuseDuplicate(input);
    const drug: CatalogDrug = { id: newId("drug"), ...input };
    const { error } = await supabase
      .from("pv_products")
      .insert({ id: drug.id, data: toJson({ ...input }) });
    if (error) throw new Error(error.message);
    await recordAudit({
      action: "PRODUCT_CREATED",
      entity: "Product",
      entityId: drug.id,
      newValue: drug.name,
      reason: "Drug added to catalog",
    });
    return drug;
  },

  /** Merges `input` over the stored entry, so fields a caller does not send
   *  (e.g. the PSUR schedule when editing the name) are kept. A key sent as
   *  undefined clears that field. */
  update: async (
    id: string,
    input: Partial<CatalogDrugInput>,
    audit?: { action: string; previousValue: string; newValue: string; reason: string },
  ): Promise<CatalogDrug> => {
    const { data: existing, error: readError } = await supabase
      .from("pv_products")
      .select("id,data,updated_at")
      .eq("id", id)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!existing) throw new Error("That drug could no longer be found.");
    const before = fromRow(existing);
    const { id: _id, ...beforeData } = before;
    const merged = { ...beforeData, ...input };
    // Only when the identity changes, so an older duplicate can still be edited.
    if (
      merged.name !== before.name ||
      merged.strength !== before.strength ||
      merged.dosageForm !== before.dosageForm
    )
      await refuseDuplicate(merged, id);
    const { data: saved, error } = await supabase
      .from("pv_products")
      .update({ data: toJson(merged), updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("updated_at", existing.updated_at)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!saved) throw new Error("The product changed while you were editing. Reload it and retry.");
    await recordAudit({
      entity: "Product",
      entityId: id,
      ...(audit ?? {
        action: "PRODUCT_UPDATED",
        previousValue: describeHolder(before),
        newValue: describeHolder(merged),
        reason: `Catalog entry for ${merged.name} edited`,
      }),
    });
    return { id, ...merged };
  },

  /** Inserts every row not already present (see findDuplicateDrug),
   *  skipping the rest as duplicates. Returns counts for the upload
   *  summary — never throws for individual duplicate rows. */
  bulkCreate: async (
    rows: CatalogDrugInput[],
    filename: string,
  ): Promise<{ created: number; skipped: number }> => {
    const known: Pick<CatalogDrug, "id" | "name" | "strength" | "dosageForm">[] =
      await products.list();
    const toInsert: { id: string; data: Json }[] = [];
    let skipped = 0;
    for (const row of rows) {
      const name = row.name.trim();
      if (!name || findDuplicateDrug(known, { ...row, name })) {
        skipped += 1;
        continue;
      }
      const id = newId("drug");
      known.push({ id, name, strength: row.strength, dosageForm: row.dosageForm });
      toInsert.push({ id, data: toJson({ ...row, name }) });
    }
    if (toInsert.length > 0) {
      const { error } = await supabase.from("pv_products").insert(toInsert);
      if (error) throw new Error(error.message);
    }
    await recordAudit({
      action: "PRODUCT_BULK_IMPORT",
      entity: "Product",
      entityId: filename,
      newValue: `${toInsert.length} drug(s) imported`,
      reason: `Imported from ${filename} (${skipped} skipped as duplicates/invalid)`,
    });
    return { created: toInsert.length, skipped };
  },

  /** Read-only, unauthenticated lookup for the public field-associate
   *  drug picker — scoped explicitly to one company, since anon has no
   *  session-derived organization to rely on. */
  listPublic: async (orgSlug: string): Promise<CatalogDrug[]> => {
    const { data, error } = await supabase.rpc("public_reporting_products", { p_slug: orgSlug });
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown as CatalogDrug[]).sort((a, b) => a.name.localeCompare(b.name));
  },
};
