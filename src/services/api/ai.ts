import { apiRequest, apiUpload } from "./client";
import type { PsurSuggestedSource } from "@/types/pv";

/**
 * Client for the server-side AI workflows (src/server/routes/ai_*.py).
 * The OpenAI API key never reaches the browser — every call here goes
 * through the FastAPI backend, which is the only thing that talks to
 * OpenAI directly. If the backend isn't configured with a key, these
 * endpoints still respond normally (ai_used: false, a human-readable
 * error) rather than failing — callers use that to fall back to
 * deterministic behaviour instead of surfacing an error.
 */

export interface AiLineListIssueOut {
  row: number;
  column: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  /** LOW means this finding depended on inferring an unfamiliar column's
   *  role, a typo/near-miss judgment call, or a plausibility check rather
   *  than an exact rule — the app never auto-applies a fix for one of
   *  these without a human deciding first. */
  confidence: "HIGH" | "LOW";
  code: string;
  message: string;
  value: string | null;
  fixable: boolean;
  source: "ai";
  /** Normalized issue classification and affected canonical field(s),
   *  used to safely merge this finding with a matching rule finding
   *  instead of showing both. Absent/empty when the model didn't (or
   *  couldn't) classify a particular finding — it still displays, just
   *  isn't merge-eligible. */
  issueType?: string | null;
  affectedFields?: string[];
}

export interface AiAnalyzeResponse {
  findings: AiLineListIssueOut[];
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
}

export interface AiColumnMappingProposal {
  column: string;
  /** null/absent is a legitimate answer — "I don't know what this column
   *  is" beats a plausible-looking wrong field. */
  field?: string | null;
  confidence: number;
  reason: string;
}

export interface AiMapColumnsResponse {
  proposals: AiColumnMappingProposal[];
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
}

export interface AiOutcomeProposal {
  term: string;
  outcome?: string | null;
  confidence: number;
  reason: string;
}

export interface AiMapOutcomesResponse {
  proposals: AiOutcomeProposal[];
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
}

export interface AiCorrection {
  row: number;
  column: string;
  new_value: string;
  reason: string;
}

export interface AiUnresolved {
  row: number;
  column: string;
  reason: string;
  /** What the AI proposed, when a guard refused it. */
  proposed?: string | null | undefined;
}

export interface AiFixResponse {
  corrections: AiCorrection[];
  unresolved: AiUnresolved[];
  ai_used: boolean;
  prompt_version: string;
  error?: string | null;
}

export interface AiPsurFindingOut {
  category: "MISSING_SECTION" | "CONSISTENCY" | "NUMERICAL" | "SIGNAL" | "BENEFIT_RISK";
  severity: "HIGH" | "MEDIUM" | "LOW";
  section: string;
  description: string;
  evidence: string;
  /** snake_case to match this file's existing wire-format convention
   *  (reporting_period, prompt_version, etc.) — converted to
   *  suggestedSource when mapped into the domain PsurFinding. Only
   *  present for MISSING_SECTION/SIGNAL/BENEFIT_RISK — see
   *  PsurSuggestedSource (types/pv.ts) for why this is a fixed category +
   *  note, never a specific document/URL/citation. */
  suggested_source?: PsurSuggestedSource | null;
  /** Which of the 14 NAFDAC V4 template sections this finding is about,
   *  and (optionally) which of the 10 deficiency types — see PsurV4SectionId
   *  / PsurDeficiencyType (types/pv.ts). Either may be null. */
  v4_section?: string | null;
  deficiency_type?: string | null;
  /** Critical-appraisal fields: what the data actually shows, the concrete
   *  next step for the reviewer, and how sure the AI is. Null when a
   *  finding carries none (e.g. the spreadsheet review). */
  scientific_interpretation?: string | null;
  reviewer_recommendation?: string | null;
  confidence?: "HIGH" | "MEDIUM" | "LOW" | null;
}

export interface AiPsurAppraisalQuestionOut {
  verdict: "SOUND" | "CONCERN" | "NOT_ASSESSABLE";
  reasoning: string;
}

export interface AiPsurSectionAppraisalOut {
  v4_section: string;
  correct: AiPsurAppraisalQuestionOut;
  classified: AiPsurAppraisalQuestionOut;
  meaningful: AiPsurAppraisalQuestionOut;
  interpreted: AiPsurAppraisalQuestionOut;
  summary: string;
  /** False when the AI returned nothing for this section. */
  returned?: boolean;
}

/** /api/ai/psur/appraise-pdf-text — the critical scientific appraisal of
 *  the whole submission (see src/server/ai/appraisal.py). */
export interface AiPsurAppraisalResponse {
  findings: AiPsurFindingOut[];
  section_appraisals: AiPsurSectionAppraisalOut[];
  product_context?: {
    product?: string | null;
    active_substance?: string | null;
    therapeutic_class?: string | null;
    approved_indications: string[];
  } | null;
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  chunks_total: number;
  chunks_read: number;
  unread_pages: string[];
  error?: string | null;
}

export interface AiPsurAdministrativeCheckOut {
  id: string;
  label: string;
  status: "YES" | "NO" | "NOT_ASSESSABLE";
  comment: string;
}

export interface AiPsurSectionCoverageOut {
  section: string;
  status: "ADEQUATELY_ADDRESSED" | "PRESENT_BUT_INCOMPLETE" | "MISSING" | "NOT_APPLICABLE";
  comment: string;
  not_applicable_justification?: string | null;
}

export interface AiPsurScreeningOut {
  administrative_checks: AiPsurAdministrativeCheckOut[];
  section_coverage: AiPsurSectionCoverageOut[];
  recommendation: "PROCEED_TO_SCIENTIFIC_REVIEW" | "RETURN_TO_MAH_FIRST";
}

export interface AiPsurSpecialPopulationItemOut {
  area:
    | "PREGNANCY_LACTATION"
    | "PAEDIATRIC"
    | "GERIATRIC"
    | "HEPATIC_IMPAIRMENT"
    | "RENAL_IMPAIRMENT"
    | "OVERDOSE_MISUSE_ABUSE_MEDICATION_ERROR"
    | "OFF_LABEL_USE"
    | "OTHER_MISSING_INFORMATION";
  status: "ADEQUATELY_ADDRESSED" | "PRESENT_BUT_INCOMPLETE" | "MISSING" | "NOT_APPLICABLE";
  comment: string;
  not_applicable_justification?: string | null;
}

export interface AiPsurKeyBenefitOut {
  benefit: string;
  evidence_source: string;
  magnitude: string;
  evidence_quality: string;
}

export interface AiPsurKeyRiskOut {
  kind: string;
  risk: string;
  severity: string;
  frequency: string;
  frequency_data_source: string;
  reversibility: string;
  duration: string;
  preventability_risk_management: string;
  comment: string;
}

export interface AiPsurMissingInformationItemOut {
  missing_information: string;
  risk_minimisation_implication: string;
}

export interface AiPsurIntegratedEffectsRowOut {
  dimension: string;
  evidence_and_uncertainty: string;
  reviewer_conclusion: string;
}

export interface AiPsurBenefitRiskOut {
  key_benefits: AiPsurKeyBenefitOut[];
  key_risks: AiPsurKeyRiskOut[];
  missing_information: AiPsurMissingInformationItemOut[];
  integrated_effects_table: AiPsurIntegratedEffectsRowOut[];
  patient_hcp_perspective: { available: boolean; summary: string };
  risk_minimisation_effectiveness: { outcome: string; comment: string };
}

/** Nigeria-specific facts for Sections 5 and 7 — narrow yes/no questions
 *  the status is derived from, rather than a per-section verdict. Never
 *  carries VigiFlow figures: there is no VigiFlow integration. */
export interface AiPsurNigerianContextOut {
  nigerian_exposure_provided?: boolean;
  nigerian_exposure_evidence?: string | null;
  nigerian_case_count_provided?: boolean;
  nigerian_case_count_evidence?: string | null;
  vigiflow_reconciliation_provided?: boolean;
  vigiflow_reconciliation_evidence?: string | null;
}

export interface AiPsurUncertaintyOut {
  category: string;
  description: string;
  impact_on_conclusion: "LOW" | "MODERATE" | "HIGH";
  addressed_by_mah: "YES" | "PARTIALLY" | "NO";
  rationale: string;
}

export interface AiPsurRecommendationOut {
  actions: string[];
  overall_outcome: string | null;
  basis: string;
}

/** Wire shape of the administrative screening checklist result.
 *
 *  `checks` deliberately does NOT include item 8 (timeliness) — the server
 *  omits it and the application computes it from the extracted DLP. Rows the
 *  model returned malformed are dropped server-side rather than guessed at,
 *  so this list can be shorter than 15; the application fills any gap with
 *  "cannot tell". */
export interface AiPsurScreeningResponse {
  submission_details?: {
    product_name: string;
    active_substance: string;
    nafdac_reg_no: string;
    mah: string;
    qppv: string;
    qppv_contact: string;
    ibd: string;
    first_nafdac_registration_date: string;
    dlp: string;
    interval_covered: string;
  } | null;
  checks: { id: string; status: string; deficiency: string }[];
  ai_used: boolean;
  prompt_version: string;
  pages_extracted?: number | null;
  truncated?: boolean;
  model?: string | null;
  error?: string | null;
  extracted_text?: string | null;
}

export interface AiPsurReviewResponse {
  findings: AiPsurFindingOut[];
  ai_used: boolean;
  prompt_version: string;
  pages_extracted?: number | null;
  truncated?: boolean;
  model?: string | null;
  error?: string | null;
  /** Best-effort product/reporting-period extraction from the document
   *  text itself — PDF review only; null when not confidently determined. */
  product?: string | null;
  reporting_period?: string | null;
  /** Marketing Authorisation Holder — same best-effort, PDF-only
   *  extraction as product/reporting_period; null when not confidently
   *  determined, never guessed. */
  mah?: string | null;
  /** Administrative Completeness Check — undefined only for responses
   *  from before this existed, or when ai_used is false. */
  screening?: AiPsurScreeningOut | null;
  /** Section 10 structured sub-tables — PDF review only. */
  benefit_risk?: AiPsurBenefitRiskOut | null;
  /** Section 9 — one entry per fixed area. PDF review only. */
  special_populations?: AiPsurSpecialPopulationItemOut[];
  uncertainties?: AiPsurUncertaintyOut[];
  nigerian_context?: AiPsurNigerianContextOut | null;
  ai_recommendation?: AiPsurRecommendationOut | null;
}

export interface AiPsurResolution {
  finding_id: string;
  resolution_text: string;
  row?: number | null;
  column?: string | null;
  new_value?: string | null;
}

export interface AiPsurUnresolved {
  finding_id: string;
  reason: string;
}

export interface AiPsurResearchCandidate {
  source_id: string;
  source_type: string;
  registry: string;
  title: string;
  /** The registry's citation, attached server-side — never model-written. */
  citation: string;
  url: string;
  published: string;
  in_interval: boolean | null;
  content: string;
  excerpt: string;
  relevance: "HIGH" | "MEDIUM" | "LOW";
  summarised_by_ai: boolean;
}

export interface AiPsurResearchResponse {
  criterion: string;
  candidates: AiPsurResearchCandidate[];
  registries: { name: string; query: string; count: number; error?: string | null }[];
  ai_used: boolean;
  prompt_version: string;
  error?: string | null;
}

export interface AiPsurRouteEvidenceResponse {
  criterion: string;
  confidence: number;
  reason: string;
  ai_used: boolean;
  prompt_version: string;
}

/** The V4 form's answers as the AI read them from the submission. Every
 *  value is what the PSUR states, with its page; null when not stated. */
export interface AiPsurV4PrefillResponse {
  fields: Record<string, string | null>;
  diseases: { disease: string; mortality: string; severity: string }[];
  exposure: {
    global_interval: string | null;
    global_cumulative: string | null;
    nigerian_interval: string | null;
    nigerian_cumulative: string | null;
    other_region: string | null;
    other_interval: string | null;
    other_cumulative: string | null;
  } | null;
  adrs: { soc: string; interval: string; cumulative: string; nigerian: string }[];
  signals: {
    signal: string;
    source: string;
    status: string;
    method: string;
    outcome: string;
    date_closed: string;
    action: string;
  }[];
  ai_used: boolean;
  model?: string | null;
  error?: string | null;
}

export interface AiPsurFixResponse {
  resolutions: AiPsurResolution[];
  unresolved: AiPsurUnresolved[];
  ai_used: boolean;
  prompt_version: string;
  error?: string | null;
}

export interface AiIcsrExtraction {
  reporterName: string | null;
  reporterQualification: string | null;
  reporterCountry: string | null;
  reporterContact: string | null;
  patientIdentifier: string | null;
  patientAge: string | null;
  patientSex: "MALE" | "FEMALE" | "UNKNOWN" | null;
  patientWeightKg: string | null;
  patientMedicalHistory: string | null;
  productName: string | null;
  productDose: string | null;
  productRoute: string | null;
  productIndication: string | null;
  therapyStartDate: string | null;
  productAction: string | null;
  reactionTerm: string | null;
  onsetDate: string | null;
  endDate: string | null;
  outcome:
    | "RECOVERED"
    | "RECOVERING"
    | "NOT_RECOVERED"
    | "RECOVERED_WITH_SEQUELAE"
    | "FATAL"
    | "UNKNOWN"
    | null;
  reportedSeriousness: "SERIOUS" | "NON_SERIOUS" | "UNASSESSED" | null;
  narrative: string | null;
  additionalInformation: string | null;
  /** Every suspected drug found — element 0 always mirrors the singular
   *  product* fields above. Absent/empty on responses from before this
   *  field existed; callers should fall back to the singular fields. */
  suspectedDrugs?: AiIcsrDrugFinding[];
  concomitantMedicines?: AiIcsrConcomitantMed[];
  /** Exact labels from the known seriousness-criteria checkbox list that
   *  the image showed as actually marked. */
  seriousnessCriteria?: string[];
  /** Meaningful fields found on the document that don't map to any
   *  canonical field above — never silently discarded just because our
   *  fixed schema has no slot for them yet. Absent on responses from
   *  before this field existed. */
  dynamicFields?: AiIcsrDynamicFieldFinding[];
  lowConfidenceFields: string[];
}

export interface AiIcsrDynamicFieldFinding {
  label: string;
  value: string | null;
  originalLabel: string | null;
  confidence: number | null;
}

export interface AiIcsrDrugFinding {
  productName: string | null;
  productDose: string | null;
  productRoute: string | null;
  productIndication: string | null;
  therapyStartDate: string | null;
  productAction: string | null;
  batchNumber: string | null;
  expiryDate: string | null;
}

export interface AiIcsrConcomitantMed {
  name: string | null;
  dose: string | null;
  indication: string | null;
}

export interface AiIcsrExtractionSummary {
  canonical_fields_detected: number;
  dynamic_fields_detected: number;
  low_confidence_fields: number;
}

export interface AiIcsrExtractionResponse {
  extracted: AiIcsrExtraction | null;
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
  extraction_summary?: AiIcsrExtractionSummary | null;
}

export interface AiCodingCandidate {
  term: string;
  rationale: string;
  confidence: number;
}

export interface AiCodingSuggestResponse {
  candidates: AiCodingCandidate[];
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
}

export interface AiLiteratureAnalysis {
  is_safety_relevant: boolean;
  products: string[];
  reaction_terms: string[];
  seriousness_criteria: string[];
  risk_level: "HIGH" | "MODERATE" | "LOW";
  summary: string;
  rationale: string;
  title?: string;
  authors?: string[];
  journal?: string;
  publication_date?: string;
  doi?: string;
  pmid?: string;
  study_design?: string;
  study_population?: string;
  participant_count?: string;
  comparator?: string;
  exposure_period?: string;
  main_safety_outcomes?: string[];
  known_risk_status?: "KNOWN_RISK" | "POTENTIAL_NEW_RISK" | "CHANGE_IN_KNOWN_RISK" | "UNCLEAR" | "NOT_ASSESSED";
  clinical_relevance?: string;
  limitations?: string[];
  extraction_confidence?: "HIGH" | "MODERATE" | "LOW" | "UNCERTAIN";
  potential_signal_candidate?: "YES" | "NO" | "UNCERTAIN";
  additional_review_needed?: string;
  supporting_excerpts?: { finding: string; excerpt: string; location: string }[];
  information_gaps?: string[];
}

export interface AiLiteratureAnalyzeResponse {
  analysis: AiLiteratureAnalysis | null;
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
}

export interface AiLiteratureDocumentResponse {
  extracted_text: string;
  truncated: boolean;
  pages_extracted?: number | null;
  analysis: AiLiteratureAnalysis | null;
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
}

/** One statement the model read out of a case, with the case fields it came
 *  from. Only field names the case actually has survive the backend. */
export interface AiC17Evidence {
  statement: string;
  sourceFields: string[];
}

export interface AiPsurProductMatchResponse {
  match_id: string | null;
  confidence: number;
  reason: string;
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
}

export interface AiReadCodeListResponse {
  entries: { field: string; code: string; meaning: string }[];
  unplaced: string[];
  ai_used: boolean;
  prompt_version: string;
  model?: string | null;
  error?: string | null;
}

export const ai = {
  status: () => apiRequest<{ configured: boolean }>("/api/ai/linelist/status"),

  linelist: {
    analyze: (body: {
      headers: string[];
      mapping: Record<string, string>;
      rows: Record<string, string>[];
    }) => apiRequest<AiAnalyzeResponse>("/api/ai/linelist/analyze", { method: "POST", body }),
    fix: (body: {
      headers: string[];
      mapping: Record<string, string>;
      rows: Record<string, string>[];
      issues: unknown[];
      /** Share of rows (0–1) in which each column is filled — the model
       *  receives only the rows with issues, so this is its view of the file. */
      column_fill?: Record<string, number>;
    }) => apiRequest<AiFixResponse>("/api/ai/linelist/fix", { method: "POST", body }),
    mapColumns: (body: { headers: string[]; rows: Record<string, string>[] }) =>
      apiRequest<AiMapColumnsResponse>("/api/ai/linelist/map-columns", {
        method: "POST",
        // Matches MAX_MAPPING_SAMPLE_ROWS on the server. Full rows still
        // pass through extraction, validation and export, never this hint request.
        body: { ...body, rows: body.rows.slice(0, 10) },
      }),
    mapOutcomes: (body: { terms: string[] }) =>
      apiRequest<AiMapOutcomesResponse>("/api/ai/linelist/map-outcomes", {
        method: "POST",
        body,
      }),
    /** Restructures a code list a person typed into (field, code, meaning)
     *  rows. Only restructures; a person confirms every row. */
    readCodeList: (body: {
      text: string;
      columns: { header: string; field: string }[];
      fields: { name: string; description: string }[];
    }) =>
      apiRequest<AiReadCodeListResponse>("/api/ai/linelist/read-code-list", {
        method: "POST",
        body,
      }),
  },

  psur: {
    /** The Review Officer's 16-item administrative screening checklist.
     *  Separate from reviewPdf: this runs on receipt, before the report is
     *  allocated for scientific assessment. */
    screenPdf: (file: File, product: string, reportingPeriod: string) =>
      apiUpload<AiPsurScreeningResponse>("/api/ai/psur/screen-pdf", file, {
        product,
        reportingPeriod,
      }),
    reviewPdf: (file: File, product: string, reportingPeriod: string) =>
      apiUpload<AiPsurReviewResponse>("/api/ai/psur/review-pdf", file, {
        product,
        reportingPeriod,
      }),
    reviewPdfText: (body: {
      filename: string;
      extractedText: string;
      product: string;
      reportingPeriod: string;
    }) =>
      apiRequest<AiPsurReviewResponse>("/api/ai/psur/review-pdf-text", {
        method: "POST",
        body,
      }),
    /** Critical scientific appraisal — same body as reviewPdfText; runs
     *  alongside it. Reads the whole document, not just the first 120k
     *  characters. */
    appraisePdfText: (body: {
      filename: string;
      extractedText: string;
      product: string;
      reportingPeriod: string;
    }) =>
      apiRequest<AiPsurAppraisalResponse>("/api/ai/psur/appraise-pdf-text", {
        method: "POST",
        body,
      }),
    reviewSpreadsheet: (body: {
      filename: string;
      columns: string[];
      rows: Record<string, string>[];
      product: string;
      reportingPeriod: string;
      stats: Record<string, unknown>;
    }) =>
      apiRequest<AiPsurReviewResponse>("/api/ai/psur/review-spreadsheet", { method: "POST", body }),
    fix: (body: {
      filename: string;
      sourceType: "PDF" | "SPREADSHEET";
      acceptedFindings: {
        id: string;
        category: string;
        section: string;
        description: string;
        evidence: string;
      }[];
      columns?: string[] | undefined;
      rows?: Record<string, string>[] | undefined;
    }) => apiRequest<AiPsurFixResponse>("/api/ai/psur/fix", { method: "POST", body }),
    /** Public-registry sources for one memo criterion. Candidates only:
     *  every one carries the registry's own citation, and none reaches the
     *  memo until an assessor accepts it. */
    research: (body: { criterion: string; substance: string; interval: string; focus?: string }) =>
      apiRequest<AiPsurResearchResponse>("/api/ai/psur/research", { method: "POST", body }),
    /** The V4 form's fields and tables, read from the submission's text. */
    v4Prefill: (body: {
      filename: string;
      extractedText: string;
      product: string;
      reportingPeriod: string;
    }) => apiRequest<AiPsurV4PrefillResponse>("/api/ai/psur/v4-prefill", { method: "POST", body }),
    /** Which memo criterion pasted text belongs to — a proposal. */
    routeEvidence: (body: { text: string }) =>
      apiRequest<AiPsurRouteEvidenceResponse>("/api/ai/psur/route-evidence", {
        method: "POST",
        body,
      }),
    /** Which IBD-register entry is the report's product, when the exact
     *  match failed (misspellings, salts, brand vs generic) — a proposal a
     *  person confirms. */
    matchProduct: (body: {
      report: { product_name: string; active_substance: string; nafdac_reg_no: string };
      candidates: {
        id: string;
        active_substance: string;
        product_names: string[];
        nafdac_reg_nos: string[];
      }[];
    }) =>
      apiRequest<AiPsurProductMatchResponse>("/api/ai/psur/match-product", {
        method: "POST",
        body,
      }),
  },

  icsr: {
    extractImage: (file: File) =>
      apiUpload<AiIcsrExtractionResponse>("/api/ai/icsr/extract-image", file),
  },

  e2b: {
    /** A suggestion about C.1.7 for one case the rule could not settle. */
    c17: (body: {
      caseId: string;
      reactions: string[];
      outcomes: string[];
      seriousnessAsReported: string | null;
      narrative: string | null;
      ruleName: string;
      ruleVersion: string;
      criteria: string[];
    }) =>
      apiRequest<{
        recommendation: string;
        confidence: number;
        supportingEvidence: AiC17Evidence[];
        contradictingEvidence: AiC17Evidence[];
        missingInformation: string[];
        reasoningSummary: string;
        ai_used: boolean;
        prompt_version: string;
        model?: string;
        error?: string;
      }>("/api/ai/e2b/c17", { method: "POST", body }),
  },

  coding: {
    /** Never returns a dictionary code — only a candidate standardised term
     *  name for a human to verify against the real MedDRA/WHODrug
     *  dictionary. See CODING_TERM_SUGGEST_PROMPT and AiCodingCandidate's
     *  code-shaped-term rejection (src/server/ai/schemas.py) for the two
     *  layers that enforce this. */
    suggest: (body: { dictionary: "MedDRA" | "WHODrug"; text: string }) =>
      apiRequest<AiCodingSuggestResponse>("/api/ai/coding/suggest", { method: "POST", body }),
  },

  literature: {
    /** Structured clinical reading of one screened article — layered on
     *  top of the deterministic keyword engine, never a replacement for
     *  it. Output is labelled AI assist; a human decides what becomes a
     *  signal or case. */
    analyze: (body: { title: string; text: string }) =>
      apiRequest<AiLiteratureAnalyzeResponse>("/api/ai/literature/analyze", {
        method: "POST",
        body,
      }),
    /** Upload an actual article document (PDF / Word / plain text): the
     *  backend extracts the text server-side and analyses it in one
     *  request. The extracted text always comes back so the keyword
     *  engine can screen it even when the AI layer is unavailable. */
    analyzeDocument: (file: File) =>
      apiUpload<AiLiteratureDocumentResponse>("/api/ai/literature/analyze-document", file),
  },
};
