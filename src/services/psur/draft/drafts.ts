import { stableEvidence } from "./stable-evidence";
import { supabase } from "@/integrations/supabase/client";
import { currentActor, newId, recordAudit, toJson } from "@/services/api/db";
import { isMissingTable } from "@/services/api/branches";
import { SECTIONS, SECTION_BY_ID, INPUTS, type DraftSectionId, type InputKey } from "./template";
import {
  selectApprovedDocumentInputs,
  mergeApprovedDocumentInputs,
  type ApprovedDocumentInput,
} from "./document-inputs";
import type { DraftFacts } from "./facts";

/** A PSUR being written by the organisation for one of its own products. */
export interface SectionState {
  /** Marked not applicable by the author, with the reason printed. */
  notApplicable?: { reason: string } | undefined;
  /** A person has read the section as it will print and accepted it. */
  reviewed?: { by: string; at: string } | undefined;
}

export interface ApprovedExternalEvidence {
  internalId: string;
  title: string;
  sourceName: string;
  sourceType: string;
  evidenceClass: string;
  jurisdiction: string;
  publicationDate?: string | null;
  retrievedAt: string;
  originalUrl: string;
  doi?: string | null;
  pmid?: string | null;
  abstract?: string | null;
  psurSections: DraftSectionId[];
  signalStatus:
    "NOT_ASSESSED" | "POTENTIAL" | "UNDER_ASSESSMENT" | "ACCEPTED" | "NOT_VALIDATED" | "MONITOR";
  reviewer: string;
  approvedAt: string;
  inclusionStatus?:
    "PENDING_REVIEW" | "INCLUDE_IN_PSUR" | "EXCLUDE_FROM_PSUR" | "CONTEXTUAL_EVIDENCE" | undefined;
  reviewerComment?: string | undefined;
  selectionOrigin?: "LITERATURE_MONITORING" | undefined;
  psurInterpretation?: string | undefined;
}

export interface AssessmentProposal {
  key: InputKey; narrative: string; source_ids: string[];
  sources: { id: string; type: string; reference: string; field?: string; title?: string }[];
}
export interface PsurDraft {
  /** Template version used for the section review marks and export structure. */
  formatVersion?: number | undefined;
  id: string;
  productId: string;
  productName: string;
  /** The reporting interval: after periodStart, up to and including the DLP. */
  periodStart: string;
  dlp: string;
  intervalMonths: number;
  ibd?: string | undefined;
  ibdUnavailableReason?: string | undefined;
  status: "DRAFT" | "SENT_TO_QC" | "ARCHIVED";
  inputs: Partial<Record<InputKey, string>>;
  sections: Partial<Record<DraftSectionId, SectionState>>;
  /** Report-specific authored overrides. Unlike catalog/record facts, these
   *  remain authoritative until the author deliberately replaces them. */
  sectionNarratives?: Partial<Record<DraftSectionId, string>> | undefined;
  /** Legacy manual selections retained for compatibility; valid open reports now enter automatically. */
  manualCaseIds?: string[] | undefined;
  manualCaseReason?: string | undefined;
  /** Reviewed duplicates or nonqualifying records, retained with an audit reason. */
  excludedCaseIds?: string[] | undefined;
  caseExclusionReason?: string | undefined;
  /** Facts from the safety database, as last refreshed. */
  facts?: DraftFacts | undefined;
  evidenceSnapshot?:
    | {
        takenAt: string;
        immutableHash: string;
        templateVersion: number;
        productId: string;
        reportingPeriod: { periodStart: string; dlp: string };
      }
    | undefined;
  /** External evidence explicitly selected by a human reviewer for PSUR use. */
  approvedExternalEvidence?: ApprovedExternalEvidence[] | undefined;
  documentEvidence?: ApprovedDocumentInput[] | undefined;
  literatureSearchHistory?: {
    runId: string; query: string; completedAt: string; fromDate?: string | null | undefined;
    toDate?: string | null | undefined; sources: string[]; retrieved: number;
  }[] | undefined;
  assessmentProposals?: { snapshotHash: string; generatedAt: string; proposals: AssessmentProposal[] } | undefined;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  sentToQc?: { by: string; at: string; documentId?: string | undefined } | undefined;
}

export class DraftsNotSetUpError extends Error {
  constructor() {
    super("PSUR drafting has not been set up on this database yet.");
  }
}

export const CURRENT_DRAFT_FORMAT_VERSION = 2;

export function migrateDraftFormat(draft: PsurDraft): PsurDraft {
  if ((draft.formatVersion ?? 1) >= CURRENT_DRAFT_FORMAT_VERSION) return draft;

  const sections = { ...draft.sections };
  const previousQueryReview = sections.S20;
  delete sections.S20;
  if (previousQueryReview) sections.QUERY_RESPONSE = previousQueryReview;

  if (sections.S21?.reviewed) {
    sections.S21 = { ...sections.S21, reviewed: undefined };
  }

  return {
    ...draft,
    formatVersion: CURRENT_DRAFT_FORMAT_VERSION,
    sections,
  };
}

function clearDataReviewMarks(sections: PsurDraft["sections"]) {
  const next = { ...sections };
  for (const section of SECTIONS) {
    if (section.source !== "AUTHOR" && next[section.id]?.reviewed) {
      next[section.id] = { ...next[section.id], reviewed: undefined };
    }
  }
  return next;
}

function fromRow(row: { id: string; data: unknown; updated_at?: string }): PsurDraft {
  const d = migrateDraftFormat(row.data as PsurDraft);
  return {
    ...d,
    id: row.id,
    updatedAt: row.updated_at ?? d.updatedAt,
    inputs: d.inputs ?? {},
    sections: d.sections ?? {},
    manualCaseIds: d.manualCaseIds ?? [],
  };
}

async function save(draft: PsurDraft, expectedUpdatedAt?: string): Promise<void> {
  const { id, ...data } = draft;
  const query = supabase.from("pv_psur_drafts")
    .update({ data: toJson(data), updated_at: draft.updatedAt })
    .eq("id", id);
  if (expectedUpdatedAt) {
    const { data: updated, error } = await query.eq("updated_at", expectedUpdatedAt).select("id");
    if (isMissingTable(error)) throw new DraftsNotSetUpError();
    if (error) throw new Error(error.message);
    if (!updated?.length) throw new Error("The draft was edited while synchronization was running. Reopen it to use the latest version.");
    return;
  }
  const { error } = await query;
  if (isMissingTable(error)) throw new DraftsNotSetUpError();
  if (error) throw new Error(error.message);
}

export const psurDrafts = {
  list: async (): Promise<PsurDraft[]> => {
    const { data, error } = await supabase.from("pv_psur_drafts").select("id,data,updated_at");
    if (isMissingTable(error)) throw new DraftsNotSetUpError();
    if (error) throw new Error(error.message);
    return (data ?? []).map(fromRow).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  get: async (id: string): Promise<PsurDraft> => {
    const { data, error } = await supabase
      .from("pv_psur_drafts")
      .select("id,data,updated_at")
      .eq("id", id)
      .maybeSingle();
    if (isMissingTable(error)) throw new DraftsNotSetUpError();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("That draft could not be found.");
    return fromRow(data);
  },

  create: async (input: {
    productId: string;
    productName: string;
    periodStart: string;
    dlp: string;
    intervalMonths: number;
    ibd?: string | undefined;
    ibdUnavailableReason?: string | undefined;
    inputs?: Partial<Record<InputKey, string>>;
  }): Promise<PsurDraft> => {
    const actor = currentActor();
    const { data: product, error: productError } = await supabase
      .from("pv_products")
      .select("id,data")
      .eq("id", input.productId)
      .maybeSingle();
    if (productError) throw new Error(productError.message);
    if (!product) throw new Error("The selected product is no longer available.");
    const productData = product.data as Record<string, unknown>;
    const approved = selectApprovedDocumentInputs(productData, input.periodStart, input.dlp);
    const baseInputs: Partial<Record<InputKey, string>> = {};
    if (typeof productData["holder"] === "string") baseInputs.mahName = productData["holder"];
    if (typeof productData["activeIngredient"] === "string")
      baseInputs.activeSubstance = productData["activeIngredient"];
    if (typeof productData["nafdacRegistrationNumber"] === "string")
      baseInputs.nafdacRegNo = productData["nafdacRegistrationNumber"];
    const now = new Date().toISOString();
    const draft: PsurDraft = {
      id: newId("psurdraft"),
      formatVersion: CURRENT_DRAFT_FORMAT_VERSION,
      ...input,
      productName:
        typeof productData["name"] === "string" ? productData["name"] : input.productName,
      status: "DRAFT",
      inputs: { ...baseInputs, ...approved.inputs, ...input.inputs },
      documentEvidence: approved.evidence,
      sections: {},
      manualCaseIds: [],
      createdBy: actor.name,
      createdAt: now,
      updatedAt: now,
    };
    const { id, ...data } = draft;
    const { error } = await supabase.from("pv_psur_drafts").insert({ id, data: toJson(data), updated_at: now });
    if (isMissingTable(error)) throw new DraftsNotSetUpError();
    if (error) throw new Error(error.message);
    await recordAudit({
      action: "PSUR_DRAFT_CREATED",
      entity: "PsurDraft",
      entityId: id,
      newValue: `${draft.productName}, DLP ${draft.dlp}`,
      reason: "PSUR draft started",
    });
    return draft;
  },

  loadApprovedInputs: async (draftId: string) => {
    const { data: row, error } = await supabase
      .from("pv_psur_drafts")
      .select("id,data,updated_at")
      .eq("id", draftId)
      .single();
    if (error) throw new Error(error.message);
    const draft = fromRow(row);
    if (draft.status !== "DRAFT")
      throw new Error("Only a draft in progress can load approved fields.");
    const { data: product, error: productError } = await supabase
      .from("pv_products")
      .select("data")
      .eq("id", draft.productId)
      .single();
    if (productError) throw new Error(productError.message);
    const approved = selectApprovedDocumentInputs(
      product.data as Record<string, unknown>,
      draft.periodStart,
      draft.dlp,
    );
    const merged = mergeApprovedDocumentInputs(
      draft.inputs,
      draft.documentEvidence ?? [],
      approved,
    );
    const sections = { ...draft.sections };
    for (const section of SECTIONS) {
      if (
        section.inputs.some((key) => merged.changed.includes(key)) &&
        sections[section.id]?.reviewed
      )
        sections[section.id] = { ...sections[section.id], reviewed: undefined };
    }
    const evidenceChanged =
      stableEvidence(draft.documentEvidence ?? []) !== stableEvidence(merged.evidence);
    if (!merged.changed.length && !evidenceChanged)
      return { draft, changed: merged.changed, skipped: merged.skipped };
    const next: PsurDraft = {
      ...draft,
      inputs: merged.inputs,
      documentEvidence: merged.evidence,
      sections,
      evidenceSnapshot: undefined,
      updatedAt: new Date().toISOString(),
    };
    const { id, ...data } = next;
    const result = await supabase
      .from("pv_psur_drafts")
      .update({ data: toJson(data), updated_at: next.updatedAt })
      .eq("id", id)
      .eq("updated_at", row.updated_at)
      .select("id");
    if (result.error) throw new Error(result.error.message);
    if (!result.data?.length)
      throw new Error("This draft changed during loading. Reload and try again.");
    await recordAudit({
      action: "PSUR_DRAFT_EDITED",
      entity: "PsurDraft",
      entityId: id,
      newValue:
        merged.changed.map((key) => INPUTS[key].label).join(", ") ||
        "Document source references refreshed",
      reason:
        "Loaded manager-approved document fields; preserved authored values and reporting-period boundaries",
    });
    return { draft: next, changed: merged.changed, skipped: merged.skipped };
  },

  /** Saves author inputs. Editing a section clears its "reviewed" mark, since
   *  what was reviewed is no longer what will print. */
  saveInputs: async (
    draft: PsurDraft,
    changes: Partial<Record<InputKey, string>>,
  ): Promise<PsurDraft> => {
    const changedKeys = (Object.keys(changes) as InputKey[]).filter(
      (k) => (changes[k] ?? "") !== (draft.inputs[k] ?? ""),
    );
    if (changedKeys.length === 0) return draft;
    const sections = { ...draft.sections };
    for (const s of SECTIONS) {
      if (s.inputs.some((k) => changedKeys.includes(k)) && sections[s.id]?.reviewed) {
        sections[s.id] = { ...sections[s.id], reviewed: undefined };
      }
    }
    const next: PsurDraft = {
      ...draft,
      inputs: { ...draft.inputs, ...changes },
      sections,
      updatedAt: new Date().toISOString(),
    };
    await save(next, draft.updatedAt);
    await recordAudit({
      action: "PSUR_DRAFT_EDITED",
      entity: "PsurDraft",
      entityId: draft.id,
      newValue: changedKeys.map((k) => INPUTS[k].label).join(", "),
      reason: "Author inputs saved",
    });
    return next;
  },

  saveSectionNarrative: async (
    draft: PsurDraft,
    id: DraftSectionId,
    narrative: string,
  ): Promise<PsurDraft> => {
    const nextNarrative = narrative.trim();
    if ((draft.sectionNarratives?.[id] ?? "") === nextNarrative) return draft;
    const next: PsurDraft = {
      ...draft,
      sectionNarratives: {
        ...(draft.sectionNarratives ?? {}),
        [id]: nextNarrative,
      },
      sections: {
        ...draft.sections,
        [id]: {
          ...draft.sections[id],
          reviewed: undefined,
        },
      },
      updatedAt: new Date().toISOString(),
    };
    await save(next, draft.updatedAt);
    await recordAudit({
      action: "PSUR_DRAFT_SECTION_EDITED",
      entity: "PsurDraft",
      entityId: draft.id,
      newValue: `${SECTION_BY_ID[id].title}: narrative saved`,
      previousValue: draft.sectionNarratives?.[id] ?? "",
      reason: "Report-specific section narrative saved",
    });
    return next;
  },

  setSection: async (
    draft: PsurDraft,
    id: DraftSectionId,
    state: SectionState,
    reason: string,
  ): Promise<PsurDraft> => {
    const next: PsurDraft = {
      ...draft,
      sections: { ...draft.sections, [id]: state },
      updatedAt: new Date().toISOString(),
    };
    await save(next, draft.updatedAt);
    await recordAudit({
      action: "PSUR_DRAFT_SECTION_UPDATED",
      entity: "PsurDraft",
      entityId: draft.id,
      newValue: `${SECTION_BY_ID[id].title}: ${reason}`,
    });
    return next;
  },

  saveFacts: async (draft: PsurDraft, facts: DraftFacts): Promise<PsurDraft> => {
    const snapshotPayload = JSON.stringify({
      draftId: draft.id,
      productId: draft.productId,
      periodStart: draft.periodStart,
      dlp: draft.dlp,
      facts,
      approvedExternalEvidence: draft.approvedExternalEvidence ?? [],
      literatureSearchHistory: draft.literatureSearchHistory ?? [],
      documentEvidence: draft.documentEvidence ?? [],
      templateVersion: draft.formatVersion ?? CURRENT_DRAFT_FORMAT_VERSION,
    });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(snapshotPayload));
    const immutableHash = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const evidenceSnapshot = {
      takenAt: facts.takenAt,
      immutableHash,
      templateVersion: draft.formatVersion ?? CURRENT_DRAFT_FORMAT_VERSION,
      productId: draft.productId,
      reportingPeriod: { periodStart: draft.periodStart, dlp: draft.dlp },
    };
    const { data: productRow, error: productError } = await supabase
      .from("pv_products")
      .select("organization_id")
      .eq("id", draft.productId)
      .maybeSingle();
    if (productError) throw new Error(productError.message);
    if (!productRow?.organization_id)
      throw new Error("The draft product organization could not be determined.");
    const { error: snapshotError } = await supabase.from("pv_psur_evidence_snapshots").insert({
      id: newId("psures"),
      organization_id: productRow.organization_id,
      psur_draft_id: draft.id,
      product_id: draft.productId,
      report_type: "PSUR",
      reporting_period: evidenceSnapshot.reportingPeriod,
      data_lock_point: draft.dlp,
      jurisdiction: "NAFDAC",
      template_version: String(evidenceSnapshot.templateVersion),
      evidence_selection: snapshotPayload,
      document_version: "draft-facts-v1",
      immutable_hash: immutableHash,
      data: toJson(evidenceSnapshot),
    });
    if (snapshotError) throw new Error(snapshotError.message);
    const next: PsurDraft = {
      ...draft,
      facts,
      evidenceSnapshot,
      sections: {
        ...clearDataReviewMarks(draft.sections),
        ...(draft.sections.S20?.reviewed ? { S20: { ...draft.sections.S20, reviewed: undefined } } : {}),
        ...(draft.sections.S21?.reviewed ? { S21: { ...draft.sections.S21, reviewed: undefined } } : {}),
      },
      updatedAt: new Date().toISOString(),
    };
    await save(next, draft.updatedAt);
    await recordAudit({
      action: "PSUR_DRAFT_DATA_REFRESHED",
      entity: "PsurDraft",
      entityId: draft.id,
      newValue: `${facts.interval.total} case(s) in the interval, extracted ${facts.takenAt}`,
    });
    return next;
  },

  setExcludedCaseIds: async (
    draft: PsurDraft,
    caseIds: string[],
    reason: string,
  ): Promise<PsurDraft> => {
    if (draft.status !== "DRAFT") throw new Error("Only an editable draft can change its case scope.");
    const excludedCaseIds = [...new Set(caseIds)].sort();
    const caseExclusionReason = reason.trim();
    if (excludedCaseIds.length && caseExclusionReason.length < 10) throw new Error("Record an exclusion reason of at least 10 characters.");
    const next: PsurDraft = {
      ...draft, excludedCaseIds,
      caseExclusionReason: excludedCaseIds.length ? caseExclusionReason : undefined,
      facts: undefined, evidenceSnapshot: undefined,
      sections: clearDataReviewMarks(draft.sections), updatedAt: new Date().toISOString(),
    };
    await save(next, draft.updatedAt);
    await recordAudit({ action: "PSUR_DRAFT_CASE_SCOPE_UPDATED", entity: "PsurDraft", entityId: draft.id,
      newValue: `Excluded case IDs: ${excludedCaseIds.join(", ") || "none"}`,
      reason: caseExclusionReason || "Removed reviewed case exclusions" });
    return next;
  },

  setManualCaseIds: async (
    draft: PsurDraft,
    caseIds: string[],
    reason: string,
  ): Promise<PsurDraft> => {
    const manualCaseIds = [...new Set(caseIds)].sort();
    const previousIds = [...(draft.manualCaseIds ?? [])].sort();
    const manualCaseReason = reason.trim();
    if (manualCaseIds.length && !manualCaseReason)
      throw new Error("Record why these non-closed cases belong in this PSUR.");
    if (
      manualCaseIds.join("\n") === previousIds.join("\n") &&
      manualCaseReason === (draft.manualCaseReason ?? "")
    )
      return draft;

    const next: PsurDraft = {
      ...draft,
      manualCaseIds,
      manualCaseReason: manualCaseIds.length ? manualCaseReason : undefined,
      facts: undefined,
      evidenceSnapshot: undefined,
      sections: clearDataReviewMarks(draft.sections),
      updatedAt: new Date().toISOString(),
    };
    await save(next, draft.updatedAt);
    await recordAudit({
      action: "PSUR_DRAFT_CASE_SCOPE_UPDATED",
      entity: "PsurDraft",
      entityId: draft.id,
      newValue: `${manualCaseIds.length} manually included non-closed case(s)`,
      reason:
        manualCaseReason || "Authorised user removed manual cases from the PSUR inclusion scope",
    });
    return next;
  },

  update: async (
    draft: PsurDraft,
    changes: Partial<PsurDraft>,
    audit: string,
  ): Promise<PsurDraft> => {
    const next: PsurDraft = { ...draft, ...changes, updatedAt: new Date().toISOString() };
    await save(next, draft.updatedAt);
    await recordAudit({
      action: "PSUR_DRAFT_UPDATED",
      entity: "PsurDraft",
      entityId: draft.id,
      newValue: audit,
    });
    return next;
  },
};
