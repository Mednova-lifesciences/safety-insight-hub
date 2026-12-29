/** Domain types mirroring the payloads the FastAPI layer will return. */

// Type-only, so this erases at compile time and creates no import cycle.
// Re-exported because a notification's audience is a list of roles, and
// every consumer of that field already imports from here.
import type { Role } from "@/lib/auth";
// Type-only as well: the V4 field catalogue lives with the report it shapes.
import type { V4FieldId } from "@/services/psur/v4-fields";
export type { Role };

export type WorkflowStep =
  "INTAKE" | "TRIAGE" | "CODING" | "REVIEW" | "QC" | "REGULATORY_READY" | "CLOSED";

export const WORKFLOW_STEPS: WorkflowStep[] = [
  "INTAKE",
  "TRIAGE",
  "CODING",
  "REVIEW",
  "QC",
  "REGULATORY_READY",
  "CLOSED",
];

export const WORKFLOW_LABELS: Record<WorkflowStep, string> = {
  INTAKE: "Intake",
  TRIAGE: "Triage",
  CODING: "Coding",
  REVIEW: "Review",
  QC: "QC",
  REGULATORY_READY: "Regulatory ready",
  CLOSED: "Closed",
};

export type Seriousness = "SERIOUS" | "NON_SERIOUS" | "UNASSESSED";
export type IntakeChannel =
  | "BRANCH"
  | "ECOMMERCE"
  | "CUSTOMER_SERVICE"
  | "REPORTING_LINK"
  | "WHATSAPP"
  | "PHONE"
  | "EMAIL"
  | "OTHER";
export type Priority = "HIGH" | "MEDIUM" | "LOW";
export type CaseOutcome =
  "RECOVERED" | "RECOVERING" | "NOT_RECOVERED" | "RECOVERED_WITH_SEQUELAE" | "FATAL" | "UNKNOWN";

export interface PatientInfo {
  identifier: string;
  age?: string | undefined;
  sex?: "MALE" | "FEMALE" | "UNKNOWN" | undefined;
  weightKg?: string | undefined;
  medicalHistory?: string | undefined;
}

export interface ReporterInfo {
  name: string;
  qualification: string;
  country: string;
  contact?: string | undefined;
  consentToContact?: boolean | undefined;
}

export interface SuspectProduct {
  reportedName: string;
  activeIngredient?: string | undefined;
  dose?: string | undefined;
  route?: string | undefined;
  indication?: string | undefined;
  therapyStart?: string | undefined;
  therapyEnd?: string | undefined;
  action?: string | undefined;
  /** Additive fields for multi-drug ICSR capture — absent on cases created
   *  before per-drug batch/expiry tracking existed. */
  batchNumber?: string | undefined;
  expiryDate?: string | undefined;
  /** Set once a coding suggestion for this product has been accepted in
   *  the coding workspace — mirrors ReactionEvent.codedTerm. Only ever
   *  written by coding.accept(), never guessed or pre-filled. */
  codedTerm?: CodedTerm | null | undefined;
}

/** A case passed on to the holder of a product someone else registered. */
export interface HolderForward {
  id: string;
  /** The suspect product the forward is about, as reported on the case. */
  productName: string;
  holder: string;
  contact?: string | undefined;
  method: "EMAIL" | "PORTAL" | "PHONE" | "LETTER" | "OTHER";
  /** Date the report was sent to the holder (YYYY-MM-DD). */
  sentOn: string;
  note?: string | undefined;
  recordedBy: string;
  recordedAt: string;
}

export interface ConcomitantMedicine {
  name: string;
  dose?: string | undefined;
  indication?: string | undefined;
}

/**
 * Case-specific information detected on a source document (image/form)
 * that doesn't map to any canonical ICSR field above — e.g. a facility
 * LGA, a hospital department, a country-specific reporting code. The
 * canonical fields above stay the single source of truth for validation,
 * E2B mapping, and workflow logic; dynamic fields exist purely so that
 * real-world source-document information is never silently discarded
 * just because this app's fixed schema doesn't have a slot for it yet.
 */
export interface DynamicField {
  id: string;
  label: string;
  value: string;
  /** The label exactly as it appeared on the source document, before any
   *  user rename — absent for a field the user added manually. */
  originalLabel?: string | undefined;
  /** 0–1, only meaningful for source === "ai_extraction". */
  confidence?: number | undefined;
  source: "ai_extraction" | "user_added";
  /** "detected" = as extracted, untouched. "edited" = a user has changed
   *  the label or value — a later extraction pass must never overwrite an
   *  "edited" field silently. "confirmed" = a user reviewed it as-is
   *  without changing it. */
  status: "detected" | "confirmed" | "edited";
  createdAt: string;
  updatedAt: string;
}

/** The AI's raw structured-extraction result, kept alongside the
 *  normalized canonical+dynamic fields for audit/traceability — never
 *  read by any business logic, purely a record of what the model
 *  actually returned before the user reviewed/edited anything. */
export interface RawExtractionRecord {
  fields: Record<string, unknown>;
  model?: string | undefined;
  promptVersion?: string | undefined;
  extractedAt: string;
}

export interface ReactionEvent {
  reportedTerm: string;
  onsetDate?: string | undefined;
  endDate?: string | undefined;
  outcome: CaseOutcome;
  codedTerm?: CodedTerm | null | undefined;
}

export interface CodedTerm {
  term: string;
  code: string;
  dictionary: "MedDRA" | "WHODrug";
  dictionaryVersion: string;
  level?: string | undefined;
  acceptedBy?: string | undefined;
  acceptedAt?: string | undefined;
}

export interface CaseSummary {
  id: string;
  patientIdentifier: string;
  /** The primary suspect product (suspectProducts[0]'s name) — deliberately
   *  the single product this app aggregates and filters cases-list/
   *  dashboard/signal views by, even on a case with multiple suspect
   *  drugs. That's an intentional simplification, not an oversight: a
   *  case with several suspect drugs is still one case for workflow and
   *  triage purposes, and its full drug list is always visible on the
   *  case detail page (CaseDetail.suspectProducts). Revisit only if
   *  per-drug (rather than per-case) aggregation is explicitly wanted. */
  product: string;
  reaction: string;
  seriousness: Seriousness;
  outcome: CaseOutcome;
  workflowStep: WorkflowStep;
  assignedTo: string;
  receivedDate: string;
  dueDate: string;
  priority: Priority;
  flags: string[];
  source: "MANUAL" | "WHATSAPP" | "LINELIST" | "EMAIL";
  /** Where the report came from. Absent on cases created before it was recorded. */
  intakeChannel?: IntakeChannel | undefined;
  /** The branch or store, only for the BRANCH channel. */
  branch?: string | undefined;
  /** Catalog id of the primary suspect product, when it was picked from the
   *  catalog. Absent on older cases, which are matched by name instead. */
  productId?: string | undefined;
  /** The reporter could not find the primary product in the catalog. */
  unlistedProduct?: boolean | undefined;
  /** Holder / manufacturer the reporter gave for an unlisted product. */
  reportedHolder?: string | undefined;
  /** Reports passed on to the product's marketing authorisation holder. */
  holderForwards?: HolderForward[] | undefined;
  /** Precomputed from CaseDetail.dynamicFields for the cases list page —
   *  count only, so the list view can show "N additional fields" without
   *  fetching every case's full detail. Absent/0 when there are none. */
  dynamicFieldsCount?: number | undefined;
  /** Precomputed "label value" join of every dynamic field, lower-cased,
   *  so the list page's existing free-text search can match against
   *  dynamic-field content without changing how that search works. */
  dynamicFieldsSearchText?: string | undefined;
}

export interface CaseDetail extends CaseSummary {
  reporter: ReporterInfo;
  patient: PatientInfo;
  suspectProducts: SuspectProduct[];
  reactions: ReactionEvent[];
  /** Non-suspect medication the patient was also taking, distinct from
   *  suspectProducts. Additive — absent/empty on cases created before
   *  concomitant-medicine capture existed. */
  concomitantMedicines?: ConcomitantMedicine[] | undefined;
  /** Additive — absent/[] on every case created before this feature
   *  existed, and never required for canonical ICSR validation, E2B
   *  generation, or workflow logic. See DynamicField's own doc comment. */
  dynamicFields?: DynamicField[] | undefined;
  /** The AI's original extraction output, if this case was created via
   *  image extraction — kept for audit only, separate from the
   *  normalized fields above. Absent for manually-typed cases. */
  rawExtraction?: RawExtractionRecord | undefined;
  narrative: string;
  reportedSeriousnessCriteria: string[];
  followUpRequests: FollowUpRequest[];
  workflowState: Record<WorkflowStep, WorkflowStepState>;
  /** WHO-UMC judgements, one per suspect drug and reaction. Written only by
   *  the database (pv_assess_causality) and cleared when a case is resubmitted. */
  causality?: CausalityRecord[] | undefined;
  /** The row's updated_at when it was read. Never stored in the case data;
   *  a save made against an older version is refused. */
  version?: string | undefined;
}

/** The WHO-UMC causality categories. */
export type CausalityCategory =
  "CERTAIN" | "PROBABLE" | "POSSIBLE" | "UNLIKELY" | "CONDITIONAL" | "UNASSESSABLE";

export interface CausalityRecord {
  /** The reported names, so changed wording needs a new assessment. */
  product: string;
  reaction: string;
  category: CausalityCategory;
  rationale: string;
  assessedBy: string;
  assessedAt: string;
}

export type WorkflowStepState = "COMPLETED" | "CURRENT" | "BLOCKED" | "ACTION_REQUIRED" | "PENDING";

export interface FollowUpRequest {
  id: string;
  caseId: string;
  requestedInformation: string;
  requestedBy: string;
  requestedAt: string;
  dueAt: string;
  status: "OPEN" | "RESPONDED" | "OVERDUE" | "CLOSED";
  channel: "WHATSAPP" | "EMAIL" | "PHONE";
  /** Set once someone marks the request responded — the note they left
   *  alongside it. Absent on requests that predate this field. */
  responseNote?: string | undefined;
  respondedBy?: string | undefined;
  respondedAt?: string | undefined;
}

export interface SeriousnessAssessment {
  caseId: string;
  reportedSeriousness: Seriousness;
  narrativeAssessment: Seriousness;
  mismatch: boolean;
  criteria: {
    criterion: string;
    detected: boolean;
    evidence: string[];
  }[];
  rationale: string;
  engineVersion: string;
  reviewState: "PENDING_REVIEW" | "REVIEWED";
  reviewedBy?: string | undefined;
  reviewDecision?: "ACCEPT_REPORTED" | "MARK_SERIOUS" | "REQUEST_INFO" | undefined;
}

export interface CodingSuggestion {
  sourceScoped?: boolean;
  id: string;
  sourceText: string;
  kind: "DRUG" | "REACTION";
  term: string;
  code: string;
  dictionary: "MedDRA" | "WHODrug";
  dictionaryVersion: string;
  matchType: "EXACT" | "SYNONYM" | "FUZZY" | "LLM_RANKED_CANDIDATE" | "AI_SUGGESTED";
  confidence: number;
  evidence: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED";
}

export interface CodingHistoryEntry {
  id: string;
  at: string;
  user: string;
  action: string;
  detail: string;
}

export interface AuditEvent {
  provenance?: "CLIENT_REPORTED" | "DATABASE_VERIFIED";
  id: string;
  timestamp: string;
  user: string;
  role: string;
  action: string;
  entity: string;
  entityId: string;
  previousValue?: string | null | undefined;
  newValue?: string | null | undefined;
  reason?: string | null | undefined;
}

export interface IntakeConversation {
  id: string;
  channel: "WHATSAPP";
  reporterName: string;
  reporterNumberMasked: string;
  lastMessage: string;
  lastMessageAt: string;
  consent: "GRANTED" | "PENDING" | "DECLINED";
  criteria: { reporter: boolean; patient: boolean; product: boolean; event: boolean };
  status: "NEW" | "IN_REVIEW" | "CONVERTED" | "NOT_A_CASE";
  linkedCaseId?: string | undefined;
}

export interface IntakeMessage {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  at: string;
  body: string;
}

export interface IntakeConversationDetail extends IntakeConversation {
  messages: IntakeMessage[];
  extracted: { field: string; value: string | null; sourceMessageId?: string | undefined }[];
  missing: string[];
}

/** How the separators that are genuinely ambiguous in AEFI line lists are
 *  read for ONE uploaded line list. Decided once per line list and saved on
 *  the job, so line-list validation, E2B preflight and E2B export all read
 *  the file the same way — and so a finalized C.1.7 decision (bound to the
 *  exact case data) stays valid across reloads. */
/** Re-exported so a job's own reading can name one without importing
 *  the E2B layer here. */
export type PatientRecordNumberSource = "GP" | "SPECIALIST" | "HOSPITAL" | "INVESTIGATION";

/** One code in a code list: under codebook key `field` ("sex", "outcome",
 *  "seriousness" = the criterion code column, …), `sourceCode` means
 *  `meaning`. */
export interface LineListCodeListEntry {
  field: string;
  sourceCode: string;
  meaning: string;
}

export interface LineListCodeList {
  entries: LineListCodeListEntry[];
  /** What the person typed, pasted or uploaded, kept as written. */
  text: string;
  /** PERSON: confirmed for this file, and wins over the file's own legend.
   *  FORM: the list saved for files with this column layout; the file's own
   *  legend wins over it for any field the legend covers. */
  origin: "PERSON" | "FORM";
  formKey: string;
  by: string;
  at: string;
}

export interface LineListParsingOptions {
  /** "Rash/Urticaria" is usually ONE source phrase (the Ondo legend itself
   *  defines codes that way), so "/" never splits reactions unless the
   *  source owner confirms it separates distinct reactions. */
  slashSeparatesReactions?: boolean | undefined;
  /** Treat the whole product cell as one medicinal product name, keeping
   *  any commas/semicolons inside it. */
  productCellIsOneName?: boolean | undefined;
  /** D.1.1.1-D.1.1.4 — whose record the patient-id column holds: a GP's,
   *  a specialist's, a hospital's, or an investigation's. ICH makes the
   *  source of the number part of the element, and a header like "Patient
   *  ID" does not say which, so a person decides it for this file. Absent
   *  means undecided, and an undecided category exports no record number
   *  rather than a guessed one. */
  patientRecordNumberSource?: PatientRecordNumberSource | undefined;
  /** Set when a person has explicitly said this file's record number is not
   *  to be exported. Distinct from simply having no answer yet: without it,
   *  clearing a choice would fall straight back to what the column's name
   *  suggests, which is not what they asked for. */
  patientRecordNumberDeclined?: boolean | undefined;
  /** Who last changed these options, and when — they change what reaches
   *  the regulator, so they are attributable. */
  setBy?: string | undefined;
  setAt?: string | undefined;
}

/** Why a case was dropped from a line list. */
export type DropReason = "DUPLICATE" | "NOT_AN_AEFI" | "INSUFFICIENT_INFORMATION" | "OTHER";

/** DROP leaves a case out of the XML but keeps it, marked, in the fixed
 *  file. STEP_DOWN holds it for later: out of the XML and out of the fixed
 *  file, until someone returns it to Keep. No decision means Keep. */
export type LineListDecisionKind = "DROP" | "STEP_DOWN";

export interface LineListDecision {
  /** 1-based data-row index — the same numbering LineListIssue.row uses. */
  row: number;
  decision: LineListDecisionKind;
  /** Required when decision is DROP. */
  reason?: DropReason | undefined;
  /** Required when reason is OTHER. Optional otherwise. */
  note?: string | undefined;
  by: string;
  at: string;
}

export type LineListChangeSource = "rule" | "ai" | "recovery";

export interface LineListChangeEvent {
  kind: "undone" | "reapplied";
  by: string;
  at: string;
}

/**
 * One automatic correction to one cell. Append-only: an entry is never
 * edited or deleted. Undo and Re-apply append to `events`, so the record of
 * what the tool changed — and what a person did about it — survives.
 */
export interface LineListChange {
  id: string;
  /** 1-based data-row index. */
  row: number;
  /** Original header text, as in rawRows. */
  column: string;
  oldValue: string;
  newValue: string;
  reason: string;
  source: LineListChangeSource;
  appliedAt: string;
  /** Oldest first. The last event decides the entry's state. */
  events: LineListChangeEvent[];
  /** Entries sharing a group are one recovery move (the value written to
   *  its column and cleared from where it was) and are undone and
   *  re-applied together. */
  group?: string | undefined;
  /** For a rule change: which normalisation rule, so the server can re-run
   *  it before the change is saved. */
  rule?: { id: string; version: string } | undefined;
}

export interface LineListJob {
  id: string;
  filename: string;
  uploadedAt: string;
  uploadedBy: string;
  rows: number;
  stage: "UPLOADED" | "MAPPED" | "NORMALISED" | "VALIDATED" | "E2B_GENERATED" | "FAILED";
  validCases: number;
  invalidCases: number;
  warnings: number;
  /** Which SourceProfile decodes this job — see
   *  services/e2b-r3/source-profiles/registry.ts. Absent on every job
   *  uploaded before a profile could be chosen, which resolves to
   *  "ondo-aefi": the only profile those jobs were ever processed against,
   *  so reading them back keeps producing exactly what it always did. */
  sourceProfileId?: string | undefined;
  /** Column header -> canonical field, as decided at upload by the keyword
   *  matcher and the AI column mapper together. */
  mapping?: Record<string, string> | undefined;
  /** Set once AI-assisted "Fix Issues" has actually applied at least one
   *  correction to this job's data. Absent until then — gates whether a
   *  "Download Fixed CSV" download has anything genuinely fixed to offer. */
  fixedAt?: string | undefined;
  /** Per-tier breakdown of the current issue list, additive alongside the
   *  three counters above (validCases/invalidCases/warnings stay
   *  CRITICAL|HIGH vs MEDIUM|LOW buckets for backward compatibility).
   *  Absent on jobs validated before four-tier severity existed. */
  criticalCount?: number | undefined;
  highCount?: number | undefined;
  mediumCount?: number | undefined;
  lowCount?: number | undefined;
  /** Set when a reviewer has explicitly overridden the "no outstanding
   *  errors" gate on E2B(R3) generation for this job — for cases where the
   *  line-list validator's remaining findings are judged intentional or
   *  incorrect for this dataset. Never clears invalidCases or the issues
   *  themselves (still real, still shown on the line-list page); only
   *  bypasses this job's export gate. Recorded for the audit trail like
   *  every other consequential decision in this app. */
  e2bOverride?: { by: string; at: string; reason?: string } | undefined;
  /** Set when an assessor has explicitly, auditedly chosen to force-export
   *  the REAL, schema-validated E2B(R3) pipeline (src/services/e2b-r3/)
   *  despite outstanding BLOCKING issues — structurally separate from
   *  e2bOverride above, which only ever affects the legacy draft
   *  generator and has no effect here. This override can rescue a case
   *  blocked only on administrative/mapping-judgment issues (e.g.
   *  unresolved outcome mapping, unconfirmed report type); it can NEVER
   *  rescue a case failing the ICH structural minimum (no identifiable
   *  patient/reporter, zero reactions, zero suspect products) or missing
   *  its own case-identity fields (C.1.1/C.1.5/C.1.8) — see
   *  E2B_NON_OVERRIDABLE_CODES in src/services/e2b-r3/validation.ts. A
   *  reason is mandatory, exactly like e2bOverride. */
  validatedE2bOverride?: { by: string; at: string; reason: string } | undefined;
  parsingOptions?: LineListParsingOptions | undefined;
  /** A code list a person supplied for this file (or the one saved for its
   *  form, attached at upload). Applied to line-list checks, E2B preflight
   *  and export alike. See services/e2b-r3/source-profiles/code-list-text.ts. */
  codeList?: LineListCodeList | undefined;
  /** Real 1-indexed sheet row of each case row, parallel to parsedRows —
   *  what a person sees in Excel. Absent on jobs uploaded before this was
   *  recorded and on jobs created from cases. */
  sourceRowNumbers?: number[] | undefined;
  /** Cases whose own data would stop them reaching VigiFlow, as of the
   *  last check (see linelist-e2b-checks.ts). */
  e2bBlockedCases?: number | undefined;
  /** Where those blockers are fixed — lets a Settings change recheck only
   *  the line lists it can affect. */
  openFixIn?: LineListFixLocation[] | undefined;
  /** Every automatic correction ever applied to this job, with the value
   *  it replaced. Supersedes lastFixCorrections, which kept only the most
   *  recent run and never the old value. Absent until Fix first changes a
   *  cell. */
  changeLog?: LineListChange[] | undefined;
  /** What Fix recorded before the change log existed: new values only, no
   *  old value, so shown read-only without Undo (spec 4.3). */
  lastFixCorrections?:
    { row: number; column: string; new_value: string; reason: string }[] | undefined;
  /** The current Drop / Step down decision per case. No entry means Keep.
   *  History lives in the audit trail. */
  decisions?: LineListDecision[] | undefined;
  /** Cross-file pairs a person looked at and said are NOT the same case
   *  (linelist-cross-duplicates pairKey), so they are not offered again. */
  notDuplicatePairs?: { key: string; by: string; at: string }[] | undefined;
  /** When the deterministic + E2B checks last ran. */
  checkedAt?: string | undefined;
  /** Goes up by one with every save; a save that read an older version is
   *  refused rather than overwriting a newer one (linelist-job-store). */
  version?: number | undefined;
}

export type LineListSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

/** A normalized, engine-agnostic classification of *what kind* of problem
 *  a finding represents — the stable identity dedup keys off, instead of
 *  a rule's fixed code string or the AI's freeform one (which will never
 *  reliably match each other verbatim). Only classifications that
 *  actually correspond to existing validation behaviour are defined. */
export type LineListIssueType =
  | "FIELD_MISSING"
  | "FIELD_VALUE_INVALID"
  | "FIELD_FORMAT_INVALID"
  | "FIELD_CONTENT_MISMATCH"
  | "CROSS_FIELD_CONTRADICTION"
  | "DATE_CHRONOLOGY"
  | "STRUCTURAL_COLUMN_SHIFT"
  | "DUPLICATE_RECORD";

export interface LineListIssue {
  row: number;
  column: string;
  severity: LineListSeverity;
  code: string;
  message: string;
  value: string | null;
  /** Whether an automatic correction is plausible via "Fix Issues".
   *  Absent on older/demo-seeded issues — treated as non-fixable. */
  fixable?: boolean;
  /** Which engine found this — shown in the UI so AI and deterministic
   *  findings are never presented as the same thing. Absent on
   *  demo-seeded issues predating this distinction. When a finding was
   *  independently identified by both engines and merged, this is the
   *  primary/authoritative one (rule, when both agree) — see `sources`
   *  for the complete provenance. */
  source?: "ai" | "rule" | undefined;
  /** Complete provenance — ["rule"], ["ai"], or ["rule","ai"] when both
   *  engines independently identified the same underlying issue and were
   *  merged into one finding. Absent on issues predating this field;
   *  callers should fall back to treating `source` as the only origin. */
  sources?: ("ai" | "rule")[];
  /** The normalized issue classification used for semantic deduplication
   *  (see mergeFindings). Absent on findings that predate this field, or
   *  on ones no classification was assigned to (e.g. the file-level
   *  NO_COLUMNS_MAPPED finding) — those are never merged across engines,
   *  which is the safe default. */
  issueType?: LineListIssueType | undefined;
  /** Canonical field name(s) this finding is actually about — more than
   *  one for a cross-field finding (e.g. ["vaccination_date","onset_date"]
   *  for a chronology conflict). A field-level finding on just
   *  ["seriousness"] must never be treated as equivalent to a cross-field
   *  finding on ["seriousness","outcome"], even on the same row. */
  affectedFields?: string[] | undefined;
  /** LOW means the finding depended on inferring an unfamiliar column's
   *  role or a judgment call rather than an exact rule — auto-fix skips
   *  these and leaves them for a human to decide either way. Rule-engine
   *  findings are always HIGH by construction. Absent on issues persisted
   *  before this distinction existed. */
  confidence?: "HIGH" | "LOW" | undefined;
  /** True when this finding would stop the case reaching VigiFlow in a
   *  validated E2B(R3) export — set for findings that come from the same
   *  E2B engine export uses (see linelist-e2b-checks.ts). */
  blocksE2b?: boolean | undefined;
  /** Where a person resolves it. FILE: correct the line list itself.
   *  OUTCOME_TERMS / REPORTER_DESIGNATIONS: decide the word once in
   *  Settings. REACTION_TERMS: pick the MedDRA term once (line-list page).
   *  SOURCE_CODEBOOK: the form's code legend is missing that code. */
  fixIn?: LineListFixLocation | undefined;
  /** The E2B(R3) element concerned, e.g. "E.i.7". */
  e2bField?: string | undefined;
  /** A correction that follows from the value itself under a named,
   *  versioned rule (linelist-normalise) — applied by Fix without the AI. */
  suggestion?: { value: string; rule: string; version: string } | undefined;
}

export type LineListFixLocation =
  | "FILE"
  | "OUTCOME_TERMS"
  | "REPORTER_DESIGNATIONS"
  | "REACTION_TERMS"
  | "SOURCE_CODEBOOK"
  /** How this file itself is read — the source form it was uploaded as. */
  | "SOURCE_FORM"
  /** Which of the four D.1.1 records the patient-id column holds. */
  | "PATIENT_RECORD_NUMBER";

/** The 13 sections of the NAFDAC PSUR/PBRER Evaluation Form V4
 *  (docs/NAFDAC_PSUR_Template_V4_Proposed.docx) — the authoritative
 *  structure every screening/review pass checks a submission against.
 *  This is the single source of truth on the frontend for rendering
 *  section-coverage and labelling a finding's v4Section; prompts.py
 *  mirrors the same section list/order for the AI side (two runtimes,
 *  duplicated deliberately, kept in sync by cross-referencing comments). */
export type PsurV4SectionId =
  | "ADMIN_SCREENING"
  | "S1_PRODUCT_REGULATORY"
  | "S2_WORLDWIDE_STATUS"
  | "S3_THERAPEUTIC_CONTEXT"
  | "S4_RSI"
  | "S5_EXPOSURE_ACTIONS"
  | "S6_LITERATURE"
  | "S7_AGGREGATE_SAFETY_DATA"
  | "S8_SIGNAL_EVALUATION"
  | "S9_SPECIAL_POPULATIONS"
  | "S10_BENEFIT_RISK"
  | "S11_UNCERTAINTIES"
  | "S12_REGULATORY_DECISION"
  | "S13_CONCLUSION_SIGNOFF";

export interface PsurV4Section {
  id: PsurV4SectionId;
  name: string;
  subItems: string[];
}

export const PSUR_V4_TEMPLATE_SECTIONS: PsurV4Section[] = [
  {
    id: "ADMIN_SCREENING",
    name: "Administrative Completeness Check",
    subItems: [
      "Follows the NAFDAC/ICH E2C(R2) recommended template",
      "Reporting interval / Data Lock Point (DLP) correctly stated/calculated",
      "All mandatory ICH E2C(R2) sections present, or absence explicitly justified",
      "Submission received within the required regulatory timeframe",
    ],
  },
  {
    id: "S1_PRODUCT_REGULATORY",
    name: "1. Product & Regulatory Information",
    subItems: [
      "Date of Review",
      "Name of Product / Strength / Dosage Form",
      "Marketing Authorisation Holder (MAH)",
      "NAFDAC Registration Number",
      "Reporting Period",
      "International Birth Date (IBD)",
      "Nigerian Birth Date (NBD)",
      "Therapeutic Indication(s)",
    ],
  },
  {
    id: "S2_WORLDWIDE_STATUS",
    name: "2. Worldwide Regulatory & Marketing Status",
    subItems: [
      "Regulatory actions this interval (approvals, refusals, suspensions, withdrawals, variations)",
      "Any action inconsistent with, or not yet reflected in, NAFDAC's current position",
    ],
  },
  {
    id: "S3_THERAPEUTIC_CONTEXT",
    name: "3. Therapeutic Context",
    subItems: [
      "Incidence and prevalence of disease",
      "Disease duration",
      "Mortality and severity of the disease",
      "Current treatment options",
      "Quality-of-life impact given current treatment options",
    ],
  },
  {
    id: "S4_RSI",
    name: "4. Reference Safety Information (RSI)",
    subItems: [
      "RSI type (SmPC/CDS/CCDS) and version",
      "Changes made this interval",
      "Rationale for the changes",
    ],
  },
  {
    id: "S5_EXPOSURE_ACTIONS",
    name: "5. Exposure & Actions Taken for Safety Reasons",
    subItems: [
      "Reporting-interval exposure (global, Nigerian, other region)",
      "Cumulative exposure",
      "Actions taken for safety reasons during the reporting interval",
    ],
  },
  {
    id: "S6_LITERATURE",
    name: "6. Literature",
    subItems: ["Studies containing relevant safety information (company-sponsored and published)"],
  },
  {
    id: "S7_AGGREGATE_SAFETY_DATA",
    name: "7. Aggregate Safety Data Summary",
    subItems: [
      "MAH summary tabulation of ADRs / SOCs requiring specific regulatory assessment",
      "Differences between Nigeria-specific and global data",
      "VigiFlow's Nigerian ICSR count (reporting-interval and cumulative, including serious cases) vs. MAH-reported Nigerian cases",
    ],
  },
  {
    id: "S8_SIGNAL_EVALUATION",
    name: "8. Signal Evaluation Log",
    subItems: [
      "Every signal new, ongoing, or closed this interval — or an explicit 'no signals under evaluation' statement",
    ],
  },
  {
    id: "S9_SPECIAL_POPULATIONS",
    name: "9. Special Populations, Special Situations & Missing Information",
    subItems: [
      "Pregnancy & lactation",
      "Paediatric population",
      "Geriatric population",
      "Hepatic impairment",
      "Renal impairment",
      "Overdose/misuse/abuse potential/medication error",
      "Off-label use",
      "Other missing information",
    ],
  },
  {
    id: "S10_BENEFIT_RISK",
    name: "10. Benefit-Risk Assessment",
    subItems: [
      "10.1 Key Benefits",
      "10.2 Key Risks (identified, potential, missing information)",
      "10.3 Integrated Benefit-Risk Effects Table",
      "10.4 Patient/HCP Perspective",
      "10.5 Risk Minimisation Measures — Effectiveness",
    ],
  },
  {
    id: "S11_UNCERTAINTIES",
    name: "11. Uncertainties Affecting the Benefit-Risk Assessment",
    subItems: [
      "Categorised uncertainties, impact on conclusion, whether the MAH addressed them, mandatory rationale",
    ],
  },
  {
    id: "S12_REGULATORY_DECISION",
    name: "12. Regulatory Decision & Recommended Actions",
    subItems: [
      "Risk minimisation considerations",
      "Overall benefit-risk outcome",
      "Next PSUR/PBRER resubmission date",
      "Follow-up required",
    ],
  },
  {
    id: "S13_CONCLUSION_SIGNOFF",
    name: "13. Conclusion, Sign-off & Document Control",
    subItems: [
      "Overall conclusion",
      "Reviewer confidence",
      "References",
      "Evaluator sign-off",
      "Peer review sign-off",
    ],
  },
];

/** A person replaced the PSUR's stated IBD with the organisation's
 *  registered one. What the PSUR said is kept: a wrongly stated IBD may
 *  mean the interval was counted from the wrong date, which is itself a
 *  finding. Kept on the document, outside the screening record, so a later
 *  checklist save does not lose it. */
export interface PsurIbdDecision {
  /** The IBD as the PSUR stated it ("" when it stated none). */
  statedInPsur: string;
  /** The registered IBD used instead, ISO yyyy-mm-dd. */
  used: string;
  registerEntryId: string;
  activeSubstance: string;
  source: string;
  by: string;
  at: string;
}

/** A person dismissed the "PSURs due and overdue" reminder that this
 *  report's forecast produced. It holds for that deadline only: a newer
 *  screened report, or a changed deadline, brings the reminder back. For
 *  the whole organisation, and audited. */
export interface PsurForecastDismissal {
  /** The deadline dismissed (ISO), or null when none could be worked out. */
  deadline: string | null;
  /** The status shown when it was dismissed, e.g. "OVERDUE". */
  status: string;
  by: string;
  role: string;
  at: string;
  reason?: string | undefined;
}

export interface PsurDocument {
  id: string;
  filename: string;
  product: string;
  ibdDecision?: PsurIbdDecision | undefined;
  forecastDismissal?: PsurForecastDismissal | undefined;
  /** SHA-256 of the uploaded file's bytes, so the exact same file is
   *  recognised again whatever it is called. Absent on reports uploaded
   *  before fingerprinting existed. */
  fileSha256?: string | undefined;
  /** Set when the officer uploaded this as the corrected version of a
   *  report that was returned to the MAH: that report's id. The link is
   *  then certain, not inferred from the product and Data Lock Point. */
  resubmissionOf?: string | undefined;
  /** Marketing Authorisation Holder — Section 1 (Product & Regulatory
   *  Information) requires this, but it is only ever populated from what
   *  the AI could actually read off the submitted document's own text
   *  (mirrors `product`/`reportingPeriod`'s extraction — see
   *  AiPsurReview.mah). Undefined when never extracted; the Executive
   *  Summary and Compliance Directive both render "Not extracted from
   *  the submitted document" rather than inventing one. */
  mah?: string | undefined;
  reportingPeriod: string;
  uploadedAt: string;
  uploadedBy: string;
  stage: "UPLOADED" | "EXTRACTED" | "REVIEWED" | "FAILED";
  pages: number;
  /** True while `pages` is only a file-size-derived guess made before
   *  anything opened the PDF. Cleared once the backend reports the real
   *  pdfplumber page count. The UI must never present an estimate as a
   *  measured figure — see the "~N pages (estimated)" rendering. */
  pagesEstimated?: boolean | undefined;
  /** PDF narrative report vs. a spreadsheet annex (e.g. a cumulative
   *  summary tabulation). Defaults to PDF for documents uploaded before
   *  this field existed. */
  sourceType?: "PDF" | "SPREADSHEET";
  /** Extracted PDF text retained so scientific review can be run by the
   * evaluator after the Review Officer hands the document onward. */
  extractedText?: string | undefined;
  /** The assessment's working sections and the cited evidence under them.
   *  Undefined until an assessor records something; the memo renders from
   *  these via the projection in assessment-memo.ts. */
  assessmentSections?: AssessmentSection[] | undefined;
  /** The ICH/CIOMS scoring matrix for this assessment, carrying who last
   *  changed a score and when. */
  ciomsMatrix?: CiomsMatrix | undefined;
  /** What the assessor has typed into the memo so far. Undefined until
   *  someone opens the memo workspace and saves. */
  memoDraft?: AssessmentMemoDraft | undefined;
  /** Administrative Completeness Check — runs immediately at upload,
   *  before detailed scientific review. Distinct pass, distinct data;
   *  never collapsed into the findings list. Absent on documents
   *  reviewed before this existed. */
  screening?: PsurScreeningResult | undefined;
  /** The completed NAFDAC PSUR Administrative Screening Checklist — the
   *  Review Officer's 16-item check, run on receipt before the report is
   *  allocated for scientific assessment. Absent on documents uploaded
   *  before the checklist existed; those carry only `screening` above. */
  administrativeScreening?: PsurAdministrativeScreening | undefined;
  /** Structured Section 10 (Benefit-Risk Assessment) sub-tables — PDF
   *  narrative reports only (a spreadsheet tabulation has no benefit-risk
   *  narrative to extract from). Every field the AI could not support
   *  from the actual text is marked accordingly, never fabricated. */
  benefitRisk?: PsurBenefitRiskAssessment | undefined;
  /** Section 9 — one item per fixed special-population/special-situation
   *  area (see PsurSpecialPopulationArea). Assessor-editable, same
   *  ownership pattern as `benefitRisk`. */
  specialPopulations?: PsurSpecialPopulationItem[] | undefined;
  /** The Nigeria-specific facts Sections 5 and 7 turn on — see
   *  PsurNigerianContext. Absent on documents reviewed before this existed. */
  nigerianContext?: PsurNigerianContext | undefined;
  /** Section 11 — one row per identified uncertainty. */
  uncertainties?: PsurUncertainty[] | undefined;
  /** Section 11's closing free-text field, "Evaluator's comments
   *  (critically assess the MAH's benefit-risk profile)" — the assessor's
   *  own critical appraisal, distinct from the per-uncertainty rationales
   *  above it. Pure assessor input; never AI-generated. */
  evaluatorComments?: string | undefined;
  /** Explicit assessor confirmation that NO uncertainties apply this
   *  interval — structurally distinct from an empty/never-touched
   *  `uncertainties` array, which only means "not yet assessed." The V4
   *  template requires Section 11 to be addressed either way; an empty
   *  list must never silently read as "confirmed none." Cleared
   *  automatically the moment an assessor adds an uncertainty (see
   *  services/api/psur.ts's updateUncertainties). */
  uncertaintiesNoneConfirmed?: { by: string; at: string; rationale: string } | undefined;
  /** The AI's non-binding starting point for Section 12 — kept
   *  structurally separate from `regulatoryDecision` (the assessor's own,
   *  actual decision) so an AI suggestion can never be mistaken for, or
   *  silently become, the regulatory conclusion. */
  aiRecommendation?: PsurAiRecommendation | undefined;
  /** The critical scientific appraisal (four questions per section) —
   *  see services/api/psur.ts runScientificReview. */
  scientificAppraisal?: PsurScientificAppraisal | undefined;
  /** Section 12 — the assessor's own decision. Undefined until an
   *  assessor actually sets it; never defaulted from aiRecommendation. */
  regulatoryDecision?: PsurRegulatoryDecision | undefined;
  /** The evaluator's own answers to the V4 form's Sections 2-8 — see
   *  PsurV4SectionAnswers. */
  v4SectionAnswers?: PsurV4SectionAnswers | undefined;
  /** The AI's extraction for the V4 form — see PsurV4Prefill. */
  v4Prefill?: PsurV4Prefill | undefined;
  /** The V4 report's page header and footer for this report. */
  v4PageText?: PsurV4PageText | undefined;
  /** When the evaluator last changed something Section 12's decision rests
   *  on (Sections 2-11). Compared with regulatoryDecision.decidedAt so the
   *  page can say the decision predates those changes — the decision itself
   *  is never altered automatically. */
  decisionInputsEditedAt?: string | undefined;
  /** Section 13 — pure assessor input, never AI-generated. */
  signOff?: PsurSignOff | undefined;
  /** Which of the three assessors' queues this document is sitting in.
   *
   *  Deliberately NOT the same axis as `stage`: that one answers "has the
   *  AI finished processing this file" (UPLOADED -> EXTRACTED -> REVIEWED),
   *  which is about the document, whereas this answers "whose desk is it
   *  on", which is about the people. Collapsing the two would quietly give
   *  every existing `stage === "REVIEWED"` check a new meaning.
   *
   *  Optional because documents created before the three-role split have
   *  no stored value. Never read this field directly — read it through
   *  deriveWorkflowStage() in services/psur/workflow.ts, which recovers a
   *  stage for those older documents from the sign-off and screening data
   *  they DO carry. */
  workflowStage?: PsurWorkflowStage | undefined;
}

/** The large parts of a report, left out of lists: its full text and the
 *  AI's working. Lists show names, statuses and decisions; the report that
 *  is opened is read in full. */
export type PsurListOmittedField =
  | "extractedText"
  | "v4Prefill"
  | "benefitRisk"
  | "assessmentSections"
  | "specialPopulations"
  | "uncertainties"
  | "nigerianContext"
  | "memoDraft"
  | "ciomsMatrix"
  | "aiRecommendation"
  | "scientificAppraisal";

/** A report as lists carry it. */
export type PsurDocumentSummary = Omit<PsurDocument, PsurListOmittedField>;

/**
 * Whose queue a periodic report is sitting in.
 *
 * NAFDAC assesses a report through three people in sequence — a Review
 * Officer who screens it, an Evaluator who performs the scientific review
 * against the V4 template, and a Peer Reviewer who checks that review and
 * signs off. This field is the single answer to which of them owns the
 * document right now; each role's dashboard and queue is a filter over it.
 *
 *   - SCREENING: with the Review Officer, not yet triaged.
 *   - RETURNED_TO_MAH: the officer sent it back; it never reached
 *     scientific review. Terminal.
 *   - AWAITING_EVALUATION: pushed to scientific review. ANY Evaluator may
 *     pick it up — queues are shared, not assigned to a named person.
 *   - AWAITING_PEER_REVIEW: an Evaluator has signed Section 13's evaluator
 *     half; any Peer Reviewer may pick it up.
 *   - PEER_REVIEWED: the Peer Reviewer has signed. Terminal FOR NOW — what
 *     happens after sign-off was left undecided, and is deliberately not
 *     modelled rather than guessed at.
 */
export type PsurWorkflowStage =
  | "SCREENING"
  | "RETURNED_TO_MAH"
  | "AWAITING_EVALUATION"
  | "AWAITING_PEER_REVIEW"
  | "PEER_REVIEWED";

/** One item in the Administrative Completeness Check (template section
 *  "Administrative Completeness Check", checked before scientific
 *  review begins). */
export interface PsurAdministrativeCheck {
  id:
    | "FOLLOWS_E2C_R2_TEMPLATE"
    | "DLP_CORRECTLY_STATED"
    | "MANDATORY_SECTIONS_PRESENT_OR_JUSTIFIED"
    | "RECEIVED_WITHIN_TIMEFRAME";
  label: string;
  status: "YES" | "NO" | "NOT_ASSESSABLE";
  comment: string;
}

/**
 * The one authoritative status vocabulary for "how well is this V4
 * section addressed" — used for the coarse per-section coverage check
 * AND for every richer sub-item breakdown (Section 9's special-population
 * areas, derived statuses for Sections 10-13). Deliberately five states,
 * not a boolean: a section existing (some text was found under it) is a
 * completely different claim from that content being SUFFICIENT — see
 * PsurSectionCoverage's own doc comment for why "present" was retired.
 *   - ADEQUATELY_ADDRESSED: the required content is sufficiently covered.
 *   - PRESENT_BUT_INCOMPLETE: the section/topic exists and has some
 *     relevant content, but material required information is missing or
 *     insufficient — NOT the same as ADEQUATELY_ADDRESSED, and NOT the
 *     same as MISSING.
 *   - MISSING: the required section/content is genuinely absent.
 *   - NOT_APPLICABLE: the requirement genuinely does not apply to this
 *     product/submission — always paired with an explicit justification
 *     (see notApplicableJustification); never used as a silent way to
 *     avoid assessing something.
 *   - ASSESSOR_PENDING: not yet assessed at all (AI review didn't run for
 *     this section, or it's a section — like 12/13 — whose completion is
 *     inherently the assessor's own act, not something the submission
 *     itself can satisfy). Never conflated with MISSING: MISSING is a
 *     claim that content is absent; ASSESSOR_PENDING is honestly "unknown
 *     until a human looks."
 */
export type PsurSectionStatus =
  | "ADEQUATELY_ADDRESSED"
  | "PRESENT_BUT_INCOMPLETE"
  | "MISSING"
  | "NOT_APPLICABLE"
  | "ASSESSOR_PENDING";

/**
 * Coarse "how well is this V4 section addressed" check — distinct from
 * the deep per-field scientific review in `AiPsurReview.findings`, but no
 * longer independently guessable: build this via
 * services/psur/section-consistency.ts's buildAuthoritativeSectionCoverage,
 * which derives Sections 9-13's status from their own richer structured
 * data (specialPopulations, benefitRisk, uncertainties, regulatoryDecision,
 * signOff) rather than trusting a second, separate AI judgement that could
 * silently disagree with the detailed findings — this is the fix for the
 * "Section 9 = Missing, but no way to see what's missing" inconsistency
 * class. `status` replaced the old `present: boolean` field (which could
 * not distinguish "adequately addressed" from "present but incomplete") —
 * see normalizeSectionCoverage for reading documents stored before this
 * change.
 */
export interface PsurSectionCoverage {
  section: PsurV4SectionId;
  status: PsurSectionStatus;
  comment: string;
  /** Required (by convention, not enforced at the type level) whenever
   *  status is NOT_APPLICABLE — the specific reason this V4 requirement
   *  genuinely doesn't apply to this product/submission. */
  notApplicableJustification?: string | undefined;
  /** Who/what most recently set this section's status — never let an
   *  AI-asserted or rule-derived status silently read as if an assessor
   *  personally judged it. */
  source: "ai" | "rule" | "assessor";
}

/**
 * The Nigeria-specific facts Sections 5 and 7 turn on, collected as narrow
 * yes/no questions rather than folded into one holistic per-section verdict
 * — see services/psur/nigeria-requirements.ts for why (a mostly-complete
 * section was absorbing a specifically-missing Nigerian datum, measured in
 * two separate live submissions).
 *
 * `vigiflowReconciliationProvided` means "the SUBMISSION states that a
 * reconciliation was performed". It never means this application queried
 * VigiFlow — there is no such integration.
 */
export interface PsurNigerianContext {
  /** Whether Section 5 must carry Nigeria-specific exposure at all. False
   *  for sources with no exposure narrative to assess (spreadsheet annexes). */
  exposureRequired: boolean;
  nigerianExposureProvided: boolean;
  nigerianExposureEvidence?: string | undefined;
  nigerianCaseCountProvided: boolean;
  nigerianCaseCountEvidence?: string | undefined;
  vigiflowReconciliationProvided: boolean;
  vigiflowReconciliationEvidence?: string | undefined;
}

/**
 * The 16 checks on NAFDAC's PSUR Administrative Screening Checklist, in the
 * document's own order and grouping.
 *
 * Completed on receipt, before a report is allocated for scientific
 * assessment. The grouping is not cosmetic — it carries the checklist's own
 * rule: a No in items 1-8 is a VALIDATION DEFICIENCY (compliance directive
 * or reject), whereas 9-16 are presence checks only, recorded for the
 * assessor and included in the directive where necessary. See
 * services/psur/screening-checklist.ts, which holds that rule in one place.
 */
export type PsurScreeningCheckId =
  // A. Submission package — items 1-4
  | "COVER_LETTER_COMPLETE"
  | "QPPV_DETAILS_STATED"
  | "ONE_PSUR_PER_ACTIVE_SUBSTANCE"
  | "PDF_OPENS_AND_FOLLOWS_TEMPLATE"
  // B. Dates and timeliness — items 5-8
  | "IBD_AND_FIRST_REGISTRATION_STATED"
  | "DLP_AND_INTERVAL_CONSISTENT"
  | "INTERVAL_CONTIGUOUS"
  | "RECEIVED_WITHIN_TIMEFRAME"
  // C. Report content present — items 9-16
  | "TITLE_PAGE_COMPLETE_AND_SIGNED"
  | "EXECUTIVE_SUMMARY_COMPLETE"
  | "SECTIONS_PRESENT_OR_JUSTIFIED"
  | "LINE_LISTING_OR_NIL_STATEMENT"
  | "LITERATURE_IN_OWN_WORDS"
  | "INTEGRATED_BENEFIT_RISK_ANALYSIS"
  | "APPENDIX_RSI_ATTACHED"
  | "PREVIOUS_QUERIES_ADDRESSED";

/**
 * The checklist's own four columns: Yes, No, N/A — plus NOT_ASSESSABLE,
 * which the paper form does not have and this one needs.
 *
 * NOT_ASSESSABLE is not a fourth opinion. It means the question cannot be
 * answered from the submitted document at all, either because the AI could
 * not find the evidence or because answering requires a NAFDAC record the
 * system does not hold (see requiresExternalRecord). Without it, a model
 * asked "does this match NAFDAC's record?" has no truthful answer available
 * and will pick Yes or No — which is exactly the failure this whole tool
 * exists to avoid.
 */
export type PsurScreeningCheckStatus = "YES" | "NO" | "NOT_APPLICABLE" | "NOT_ASSESSABLE";

/** One row of section B. */
export interface PsurScreeningCheckItem {
  id: PsurScreeningCheckId;
  status: PsurScreeningCheckStatus;
  /** The checklist's "Deficiency noted" column. */
  deficiency: string;
  /** True while this row is still the AI's proposal. Cleared the moment an
   *  officer sets the row themselves, so the page can always show which
   *  answers a human has actually stood behind. */
  assistGenerated: boolean;
}

/**
 * Section A of the checklist — the submission's identifying details.
 *
 * Every field is only ever what could be read off the submitted document
 * (or, for dateReceived, what this system knows because it took the
 * upload). Empty means "not found", never a guess: an invented NAFDAC
 * registration number on a screening record would be far worse than a
 * blank one an officer fills in.
 *
 * `daysDlpToReceipt` is deliberately NOT stored — it is derived from dlp
 * and dateReceived, and a stored copy could disagree with them.
 */
export interface PsurSubmissionDetails {
  productName: string;
  activeSubstance: string;
  nafdacRegNo: string;
  mah: string;
  qppv: string;
  qppvContact: string;
  /** International Birth Date. */
  ibd: string;
  firstNafdacRegistrationDate: string;
  /** Data Lock Point. */
  dlp: string;
  intervalCovered: string;
  dateReceived: string;
}

/** Section C — the officer's decision. Mirrors the form's three boxes. */
export type PsurScreeningOutcomeDecision =
  "ACCEPTED_FOR_ASSESSMENT" | "COMPLIANCE_DIRECTIVE" | "NOT_ACCEPTED_RESUBMIT";

export interface PsurScreeningOutcome {
  decision: PsurScreeningOutcomeDecision;
  /** The checklist's "CD — items no.: ____" field, as item NUMBERS (1-16)
   *  so it reads the way the paper form does. Derived from the failed
   *  checks rather than typed, so it cannot disagree with section B. */
  citedItems: number[];
  /** "Deficiencies / action required" — what the MAH must do. */
  deficiencies: string;
  /** The officer's own closing assessment of the submission. Distinct from
   *  `deficiencies`, which is addressed to the MAH: this is the screening
   *  record's conclusion, and it is what the evaluator reads first. */
  conclusions: string;
  /** The name the officer signs with, as the form's sign-off block asks
   *  for. Kept separate from `by` (the account that acted): a signature is
   *  a claim a person makes, an account is a fact the system records, and
   *  a regulatory record wants both. */
  officerName: string;
  /** The date by which the MAH must respond, printed on the directive.
   *  Required whenever a directive is issued — a directive with no date to
   *  answer by is not actionable, and the MAH cannot be late for a deadline
   *  nobody set. Empty when the submission was simply accepted. */
  mahResponseDeadline: string;
  /** Asked for only when the report goes back to the MAH, labelled on the
   *  form and printed on the directive as "PSUR/PBRER resubmission date":
   *  the date the corrected report is due back. (The stored name is older
   *  than that use and is kept so saved records still read.) It is not the
   *  next periodic report's date, and the due-date forecast never treats it
   *  as one for a returned report. Separate from mahResponseDeadline, the
   *  date for answering the directive itself. */
  nextPsurDueDate: string;
  /** Section C's sign-off block. The signature is the officer's password
   *  confirmation, not a typed name — see ConfirmWithPassword. */
  by: string;
  at: string;
}

/**
 * A completed PSUR Administrative Screening Checklist.
 *
 * Distinct from PsurScreeningResult below, which is the earlier and much
 * smaller four-item check. That one is kept because eight live documents
 * already carry it; this is what a newly screened report gets.
 */
export interface PsurAdministrativeScreening {
  performedAt: string;
  submissionDetails: PsurSubmissionDetails;
  checks: PsurScreeningCheckItem[];
  /** True while nothing here has been confirmed by an officer. */
  assistGenerated: boolean;
  /** Undefined until the officer actually decides. Never defaulted from
   *  the derived recommendation — the same separation aiRecommendation and
   *  regulatoryDecision keep in the scientific review. */
  outcome?: PsurScreeningOutcome | undefined;
}

export interface PsurScreeningResult {
  performedAt: string;
  administrativeChecks: PsurAdministrativeCheck[];
  /** Coarse "does this section appear to be addressed at all" check —
   *  distinct from the deep per-field scientific review that follows. */
  sectionCoverage: PsurSectionCoverage[];
  /** A recommendation for the assessor, never an automatic decision —
   *  see recordScreeningOverride in psur.ts. */
  recommendation: "PROCEED_TO_SCIENTIFIC_REVIEW" | "RETURN_TO_MAH_FIRST";
  assistGenerated: boolean;
  humanOverride?:
    | {
        decision: "PROCEED_TO_SCIENTIFIC_REVIEW" | "RETURN_TO_MAH_FIRST";
        by: string;
        at: string;
        rationale: string;
      }
    | undefined;
}

/** The 10 deficiency categories from the product-owner spec — a richer
 *  classification layered ON TOP OF (not replacing) PsurFinding.category,
 *  which stays for backward compatibility with findings stored before
 *  this existed. Never force every finding into one of these if the
 *  evidence doesn't actually support that categorisation — optional. */
export type PsurDeficiencyType =
  | "MISSING_INFORMATION"
  | "INCOMPLETE_INFORMATION"
  | "INADEQUATE_EVIDENCE"
  | "INCONSISTENCY"
  | "UNCLEAR_AMBIGUOUS_INFORMATION"
  | "UNSUPPORTED_CLAIM"
  | "MISSING_REQUIRED_SECTION"
  | "INSUFFICIENT_LOCAL_EVIDENCE"
  | "ADDITIONAL_LITERATURE_REQUIRED"
  | "DATA_DISCREPANCY"
  /** The MAH presented an item under the wrong heading/category — e.g.
   *  an investigational therapeutic use listed as a safety signal. */
  | "MISCLASSIFICATION"
  /** The MAH (or a naive reading) misread what its own data shows — e.g.
   *  indication-stratified trial data treated as interval/cumulative. */
  | "MISINTERPRETATION";

/** One of the assessors' four questions, answered for one section. */
export type PsurAppraisalVerdict = "SOUND" | "CONCERN" | "NOT_ASSESSABLE";

export interface PsurAppraisalQuestion {
  verdict: PsurAppraisalVerdict;
  reasoning: string;
}

/** The critical appraisal of one V4 section: is what the MAH presented
 *  correct, appropriately classified, scientifically meaningful and
 *  adequately interpreted? AI-generated, non-binding guidance. */
export interface PsurSectionAppraisal {
  v4Section: PsurV4SectionId;
  correct: PsurAppraisalQuestion;
  classified: PsurAppraisalQuestion;
  meaningful: PsurAppraisalQuestion;
  interpreted: PsurAppraisalQuestion;
  summary: string;
  /** False when the AI returned nothing for this section — a failure, not
   *  a statement about the submission. Absent on older documents (= true). */
  returned?: boolean | undefined;
}

export interface PsurScientificAppraisal {
  generatedAt: string;
  model?: string | undefined;
  sections: PsurSectionAppraisal[];
  productContext?:
    | {
        product?: string | undefined;
        activeSubstance?: string | undefined;
        therapeuticClass?: string | undefined;
        approvedIndications: string[];
      }
    | undefined;
  /** Page ranges the appraisal could not read — never a clean bill. */
  unreadPages: string[];
  /** Set when the appraisal could not run at all; sections is then []. */
  error?: string | undefined;
}

export type PsurEvidenceQuality = "HIGH" | "MODERATE" | "LOW" | "VERY_LOW" | "NOT_ASSESSABLE";

export interface PsurKeyBenefit {
  id: string;
  benefit: string;
  evidenceSource: string;
  magnitude: string;
  evidenceQuality: PsurEvidenceQuality;
}

export interface PsurKeyRisk {
  id: string;
  kind: "IDENTIFIED" | "POTENTIAL";
  risk: string;
  severity: string;
  frequency: string;
  /** The template requires an appropriate denominator/category AND the
   *  data source for any frequency estimate — never a bare number with
   *  no provenance. */
  frequencyDataSource: string;
  reversibility: string;
  duration: string;
  preventabilityRiskManagement: string;
  comment: string;
}

export interface PsurMissingInformationItem {
  id: string;
  missingInformation: string;
  riskMinimisationImplication: string;
}

export interface PsurIntegratedEffectsRow {
  dimension:
    "CONDITION_UNMET_NEED" | "CURRENT_TREATMENT_OPTIONS" | "BENEFIT" | "RISK" | "RISK_MANAGEMENT";
  evidenceAndUncertainty: string;
  reviewerConclusion: string;
}

export interface PsurBenefitRiskAssessment {
  keyBenefits: PsurKeyBenefit[];
  keyRisks: PsurKeyRisk[];
  missingInformation: PsurMissingInformationItem[];
  /** Synthesised BEFORE the overall conclusion — the template requires
   *  evidence and uncertainty for each dimension to be shown, not skipped
   *  in favour of jumping straight to a verdict. */
  integratedEffectsTable: PsurIntegratedEffectsRow[];
  patientHcpPerspective: { available: boolean; summary: string };
  riskMinimisationEffectiveness: {
    outcome:
      "NOT_APPLICABLE" | "EFFECTIVE" | "PARTIALLY_EFFECTIVE" | "NOT_EFFECTIVE" | "NOT_ASSESSABLE";
    comment: string;
  };
  assistGenerated: boolean;
}

export type PsurUncertaintyCategory =
  | "DATA_LIMITATIONS_UNDERREPORTING"
  | "LIMITED_NIGERIAN_EXPOSURE"
  | "MISSING_SUBPOPULATION_DATA"
  | "SHORT_FOLLOWUP_DURATION"
  | "STUDY_DESIGN_LIMITATIONS"
  | "LIMITED_GENERALISABILITY"
  | "OTHER";

export interface PsurUncertainty {
  id: string;
  category: PsurUncertaintyCategory;
  description: string;
  impactOnConclusion: "LOW" | "MODERATE" | "HIGH";
  /** Whether the MAH satisfactorily addressed this uncertainty — the
   *  template requires this judgement to be tied to a specific
   *  uncertainty, never a blanket statement. */
  addressedByMah: "YES" | "PARTIALLY" | "NO";
  rationale: string;
}

/** The 8 areas Section 9 (Special Populations, Special Situations &
 *  Missing Information) requires — mirrors the sub-items list on
 *  PSUR_V4_TEMPLATE_SECTIONS's S9 entry and prompts.py's
 *  PSUR_V4_SECTION_CHECKLIST. Fixed, not free-form: every submission is
 *  judged against the SAME 8 areas, so a genuinely not-applicable area
 *  (e.g. a product with no paediatric indication) is recorded as such
 *  explicitly rather than simply never appearing. */
export type PsurSpecialPopulationArea =
  | "PREGNANCY_LACTATION"
  | "PAEDIATRIC"
  | "GERIATRIC"
  | "HEPATIC_IMPAIRMENT"
  | "RENAL_IMPAIRMENT"
  | "OVERDOSE_MISUSE_ABUSE_MEDICATION_ERROR"
  | "OFF_LABEL_USE"
  | "OTHER_MISSING_INFORMATION";

/** One area's assessment within Section 9. Reusing PsurSectionStatus
 *  (rather than a bespoke enum) is deliberate: "adequately addressed /
 *  present but incomplete / missing / not applicable / assessor pending"
 *  means exactly the same thing at this granularity as it does for a
 *  whole section — see PsurSectionStatus's doc comment. The overall S9
 *  section-coverage status is DERIVED from these 8 items (see
 *  section-consistency.ts's deriveStatusFromItems) rather than judged
 *  independently, so the coarse coverage view and this detail can never
 *  silently disagree. */
export interface PsurSpecialPopulationItem {
  area: PsurSpecialPopulationArea;
  status: PsurSectionStatus;
  comment: string;
  notApplicableJustification?: string | undefined;
  source: "ai" | "rule" | "assessor";
}

export type PsurRiskMinimisationAction =
  | "NO_ACTION_REQUIRED"
  | "CONTINUE_ROUTINE_PV"
  | "REQUEST_ADDITIONAL_INFO_FROM_MAH"
  | "REQUEST_MAH_CLARIFICATION"
  | "TARGETED_COMMUNICATION_SAFETY_LETTER"
  | "SUBMIT_UPDATE_RMP"
  | "PROPOSAL_FOR_PASS"
  | "UPDATE_SMPC_PIL_LABEL"
  | "REFER_TO_EXPERT_ADVISORY_COMMITTEE"
  | "RECOMMEND_SUSPENSION_WITHDRAWAL";

export type PsurOverallBenefitRiskOutcome =
  "FAVOURABLE" | "FAVOURABLE_WITH_CONDITIONS" | "UNCERTAIN_REQUIRES_FOLLOWUP" | "UNFAVOURABLE";

/** AI's non-binding starting point for section 12 — see PsurDocument.aiRecommendation. */
export interface PsurAiRecommendation {
  actions: PsurRiskMinimisationAction[];
  overallOutcome: PsurOverallBenefitRiskOutcome | undefined;
  basis: string;
}

/** The assessor's own decision — see PsurDocument.regulatoryDecision. */
export interface PsurRegulatoryDecision {
  actions: PsurRiskMinimisationAction[];
  overallOutcome: PsurOverallBenefitRiskOutcome | undefined;
  basis: string;
  /** The V4 template's separate "Specific safety/benefit–risk finding
   *  supporting the recommendation" field — the concrete finding the
   *  recommendation rests on, deliberately distinct from `basis` (the
   *  reasoning). Kept apart so a recommendation can never be justified by
   *  reasoning alone with no identified finding behind it. */
  supportingFinding?: string | undefined;
  /** When the NEXT periodic report is due — a reporting-cycle date. Never
   *  the deadline for answering this directive; the two were previously
   *  liable to be read as one. */
  nextPsurDueDate?: string | undefined;
  /** The date by which the MAH must respond to this assessment's requests.
   *  Distinct from nextPsurDueDate and rendered separately in the
   *  Compliance Directive. */
  mahResponseDeadline?: string | undefined;
  /** What the MAH must supply, in the assessor's words — the substance of
   *  the follow-up, as opposed to its date. */
  followUpRequired?: string | undefined;
  decidedBy: string;
  decidedAt: string;
}

/**
 * The evaluator's answers to the V4 form's Sections 2-8 that are not
 * research: the form's three tick boxes, and the evaluator's own wording of
 * each section's assessment. A tick left undefined falls back to what the
 * research implies (VigiFlow research filed means VigiFlow was checked);
 * an assessment left undefined prints the AI's, marked as not yet reviewed.
 */
export interface PsurV4SectionAnswers {
  /** Section 2: "Any action inconsistent with, or not yet reflected in,
   *  NAFDAC's current position on this product?" */
  s2Inconsistent?: boolean | undefined;
  /** Section 2's "If yes, explain". Printed before any research filed
   *  under that field. */
  s2Explanation?: string | undefined;
  /** Section 1's "Therapeutic Indication(s)". Falls back to the memo's
   *  therapeutic category for reports assessed before this existed. */
  therapeuticIndication?: string | undefined;
  /** Section 1's table as the evaluator corrected it. A row left empty
   *  prints what the administrative screening recorded. */
  s1?: Partial<Record<V4Section1Row, string>> | undefined;
  /** Section 7: "Attach or reproduce the MAH's summary tabulation of ADRs…" */
  s7AdrTabulation?: boolean | undefined;
  /** Section 7: "Check VigiFlow for the Nigerian component…" */
  s7VigiflowChecked?: boolean | undefined;
  /** Section -> the evaluator's reviewed assessment of it. Its presence
   *  is what marks a section reviewed: the section's fields and tables
   *  below are saved with it, and from then on print as the evaluator's. */
  assessments?: Partial<Record<PsurV4SectionId, PsurReviewedAssessment>> | undefined;
  /** The evaluator's own answer to each free-text field of the form, in
   *  their words. Research filed under the field prints after it. */
  fields?: Partial<Record<V4FieldId, string>> | undefined;
  /** The form's tables, as the evaluator completed them. */
  tables?: PsurV4Tables | undefined;
  /** Section 8: "state 'No signals under evaluation this interval' if
   *  genuinely applicable". */
  noSignals?: boolean | undefined;
  updatedBy?: string | undefined;
  updatedAt?: string | undefined;
}

/** The rows of Section 1's table other than the therapeutic indication. */
export type V4Section1Row = "dateOfReview" | "product" | "mah" | "regNo" | "period" | "ibd" | "nbd";

/** Section 3: "Disease | Mortality | Severity". */
export interface V4DiseaseRow {
  disease: string;
  mortality: string;
  severity: string;
}

/** One row of Section 5's exposure table. */
export interface V4ExposureRow {
  interval: string;
  cumulative: string;
}

/** Section 5: global, Nigerian and one other region, interval and
 *  cumulative. */
export interface V4ExposureTable {
  global: V4ExposureRow;
  nigerian: V4ExposureRow;
  /** "Another relevant region (if applicable)" — named by the evaluator. */
  otherRegion: string;
  other: V4ExposureRow;
}

/** Section 7: "SOC / Event | Reporting interval | Cumulative | Nigerian
 *  cases | Reviewer assessment". */
export interface V4AdrRow {
  soc: string;
  interval: string;
  cumulative: string;
  nigerian: string;
  assessment: string;
}

/** Section 8: "Signal / Term | Source | Status | Method of Evaluation |
 *  Outcome | Date Closed | Regulatory action". */
export interface V4SignalRow {
  signal: string;
  source: string;
  status: string;
  method: string;
  outcome: string;
  dateClosed: string;
  action: string;
}

export interface PsurV4Tables {
  diseases?: V4DiseaseRow[] | undefined;
  exposure?: V4ExposureTable | undefined;
  adrs?: V4AdrRow[] | undefined;
  signals?: V4SignalRow[] | undefined;
}

/**
 * What the AI read from the submission for the V4 form's fields and
 * tables. A starting point only: kept apart from the evaluator's answers
 * (PsurV4SectionAnswers), and printed in the V4 report marked as not yet
 * reviewed until the evaluator reviews that section.
 */
export interface PsurV4Prefill {
  fields: Partial<Record<V4FieldId, string>>;
  tables: PsurV4Tables;
  generatedAt: string;
  model?: string | undefined;
  /** Set when the extraction could not run; the form stays blank. */
  error?: string | undefined;
}

/** The V4 report's page header and footer — the template's, by default,
 *  and editable because the SOP reference and version change. */
export interface PsurV4PageText {
  annexure: string;
  sopRef: string;
  title: string;
  footer: string;
  updatedBy?: string | undefined;
  updatedAt?: string | undefined;
}

export interface PsurReviewedAssessment {
  text: string;
  by: string;
  at: string;
}

/** Section 13 — pure assessor input, never AI-generated. */
export interface PsurSignOff {
  conclusion: string;
  reviewerConfidence: "HIGH" | "MEDIUM" | "LOW" | undefined;
  references: string;
  evaluatorName?: string | undefined;
  evaluatorSignedAt?: string | undefined;
  /** SHA256 of the evaluator's signature (derived from document id, name and timestamp) */
  evaluatorSignatureSha?: string | undefined;
  peerReviewerName?: string | undefined;
  peerReviewedAt?: string | undefined;
  /** SHA256 of the peer reviewer's signature (derived from document id, name and timestamp) */
  peerReviewerSignatureSha?: string | undefined;
}

/** A pointer to WHERE an assessor can go look for evidence a finding says
 *  is missing/weak — never a specific document title, URL, or citation
 *  (that would be an invented authoritative fact in a regulatory tool).
 *  Every category is one the NAFDAC PSUR/PBRER assessor template itself
 *  already names as a place to check (VigiFlow, the MAH, literature
 *  review, RSI/SmPC, other regulators' actions, patient/HCP feedback,
 *  RMP/PASS) — never invented. `note` is general guidance ("search for
 *  X-type studies", "ask the MAH for Y"), not a fabricated source name. */
export interface PsurSuggestedSource {
  type:
    | "VIGIFLOW_NIGERIA"
    | "REQUEST_FROM_MAH"
    | "PUBLISHED_LITERATURE"
    | "REFERENCE_SAFETY_INFORMATION"
    | "WORLDWIDE_REGULATORY_ACTIONS"
    | "PATIENT_HCP_FEEDBACK"
    | "RISK_MANAGEMENT_PLAN"
    | "OTHER";
  note: string;
}

/** Where a piece of assessment evidence came from.
 *
 *  PsurSuggestedSource's union MINUS "REQUEST_FROM_MAH" — that is an
 *  action, not a source an assessor can cite — PLUS "SUBMITTED_PSUR",
 *  for evidence read out of the MAH's own document. */
export type EvidenceSourceType =
  | "VIGIFLOW_NIGERIA"
  | "PUBLISHED_LITERATURE"
  | "REFERENCE_SAFETY_INFORMATION"
  | "WORLDWIDE_REGULATORY_ACTIONS"
  | "PATIENT_HCP_FEEDBACK"
  | "RISK_MANAGEMENT_PLAN"
  | "SUBMITTED_PSUR"
  | "OTHER";

/**
 * One piece of cited evidence behind an assessment.
 *
 * Append-only: an entry is never edited in place. A correction is a NEW
 * entry carrying `supersedes`, so the record of what an assessor actually
 * relied on at sign-off survives.
 *
 * `citation` is required because an assertion nobody can check has no
 * place in a signed regulatory assessment, and `acceptedBy` is what
 * separates a candidate from evidence.
 */
export interface EvidenceEntry {
  id: string;
  section: PsurV4SectionId;
  /** The memo criterion this was gathered for. A working section can feed
   *  more than one criterion (S5 feeds both 8 and 9), so without this an
   *  entry would print under every criterion its section feeds. Absent on
   *  entries recorded before it existed; those follow their section. */
  criterion?: MemoCriterionId | undefined;
  sourceType: EvidenceSourceType;
  /** URL, DOI or document reference. Required — see above. */
  citation: string;
  content: string;
  origin: "ai" | "assessor";
  addedBy: string;
  addedAt: string;
  /** Unset means a candidate that has not been accepted; it never renders. */
  acceptedBy?: string | undefined;
  acceptedAt?: string | undefined;
  /** The id of an entry this one replaces. The superseded entry is kept. */
  supersedes?: string | undefined;
  /** A candidate an assessor turned down. Kept, not deleted, so the record
   *  shows what was looked at and set aside; it never renders. */
  rejectedBy?: string | undefined;
  rejectedAt?: string | undefined;
  /** Accepted evidence taken back out of the memo — when the finding it
   *  resolved is reopened. Kept on record; it never renders again. */
  withdrawnBy?: string | undefined;
  withdrawnAt?: string | undefined;
  /** The review finding this evidence resolved, when it was entered through
   *  "Resolve with research" on that finding. */
  findingId?: string | undefined;
  /** The V4 evaluation-form field this research answers. Absent on entries
   *  recorded before the V4 report existed — see fieldForEvidence. */
  v4Field?: V4FieldId | undefined;
}

/** One of the 14 working sections, with the evidence gathered under it. */
export interface AssessmentSection {
  section: PsurV4SectionId;
  /** What the MAH's own submission says, as extracted. */
  mahStated?: string | undefined;
  /** The assessor's own words for this section. */
  assessorNarrative?: string | undefined;
  evidence: EvidenceEntry[];
}

/** Seriousness / Duration / Incidence, scored per the CIOMS matrix. */
export interface CiomsScoreRow {
  seriousness: number;
  duration: number;
  incidence: number;
}

/** One adverse reaction scored as its own column. */
export interface CiomsAdrColumn {
  reaction: string;
  scores: CiomsScoreRow;
}

export interface CiomsMatrix {
  epidemiologyOfDisease: CiomsScoreRow;
  effectivenessOfProduct: CiomsScoreRow;
  adrs: CiomsAdrColumn[];
  /** Who last changed a score, and when. Both assessor roles may. */
  lastEditedBy?: string | undefined;
  lastEditedAt?: string | undefined;
}

export interface CiomsBand {
  label: string;
  /** Inclusive. */
  min: number;
  /** Inclusive. Omit for the open-ended top band. */
  max?: number | undefined;
}

/**
 * The scale meaning, band boundaries and verdict rule behind the matrix.
 *
 * Ships `provisional: true`, derived from the single supplied Tramadol
 * memo. While provisional, the memo records that a provisional rubric was
 * used, and the assessor must confirm both the band label and the verdict
 * every time. See the spec, section 6.
 */
export interface CiomsRubric {
  provenance: string;
  provisional: boolean;
  bands: CiomsBand[];
  /** Described for the assessor to read; never silently applied. */
  verdictRule?: string | undefined;
}

/** The 11 rows of the memo's review-criteria table, in the form's order. */
export type MemoCriterionId =
  | "PRODUCT_IDENTITY"
  | "REPORTING_INTERVAL"
  | "THERAPEUTIC_CATEGORY"
  | "DATE_RECEIVED"
  | "INTERNATIONAL_BIRTH_DATE"
  | "NIGERIA_BIRTH_DATE"
  | "RSI_CHANGES"
  | "WORLDWIDE_ACTIONS"
  | "PATIENT_EXPOSURE"
  | "RELEVANT_STUDIES"
  | "OVERALL_SAFETY_EVALUATION";

export interface MemoCriterion {
  id: MemoCriterionId;
  number: number;
  /** The criterion as the form words it. */
  label: string;
  /** The Remarks column. Never blank — see NOT_ESTABLISHED. */
  remarks: string;
  /** Citations backing the remarks, in order. */
  citations: string[];
  /** True when no accepted evidence or fact established this criterion. */
  unestablished: boolean;
  /** The form's Yes/No answer, printed above the remarks as the supplied
   *  memo does ("Yes", or for criterion 9 one line per question). Only
   *  ever what the assessor chose; never inferred from the evidence. */
  answer?: string | undefined;
}

/** The Yes/No answers the memo form asks for. Criterion 9 asks two. */
export interface MemoAnswers {
  RSI_CHANGES?: "Yes" | "No" | undefined;
  WORLDWIDE_ACTIONS?: "Yes" | "No" | undefined;
  RELEVANT_STUDIES?: "Yes" | "No" | undefined;
  PATIENT_EXPOSURE_AFRICAN?: "Yes" | "No" | undefined;
  PATIENT_EXPOSURE_NIGERIAN?: "Yes" | "No" | undefined;
}

/**
 * Everything the assessor types into the memo that is not evidence.
 *
 * Persisted on the document so an Evaluator can stop and resume, and so the
 * Peer Reviewer sees the same draft. `bandConfirmed` and `verdictConfirmed`
 * are empty until a person confirms them: the rubric's proposals are shown
 * beside them and never copied in on their own (spec section 6).
 */
export interface AssessmentMemoDraft {
  /** The part after MEMO_REFERENCE_PREFIX, e.g. "455/III". */
  referenceSuffix: string;
  memoDate: string;
  to: string;
  from: string;
  signatory: string;
  signatoryTitle: string;
  locationAddress: string;
  productNameAndStrength: string;
  therapeuticCategory: string;
  mahName: string;
  answers: MemoAnswers;
  /** Criterion 11 in the assessor's own words, one risk per line, most
   *  serious first. Accepted evidence under the same criterion is cited
   *  beneath it. */
  overallSafetyEnumeration: string;
  /** Criteria 7-10's "if yes, give a brief highlight", in the assessor's
   *  own words. Printed before the research cited under the criterion. */
  highlights?: Partial<Record<MemoCriterionId, string>> | undefined;
  bandConfirmed: string;
  verdictConfirmed: string;
  analysisOfMatrix: string;
  conclusion: string;
  updatedBy?: string | undefined;
  updatedAt?: string | undefined;
}

export interface AssessmentMemoModel {
  /** Full reference, e.g. "NAFDAC/PV/GCIOMS/455/III". */
  referenceNumber: string;
  memoDate: string;
  to: string;
  from: string;
  subject: string;
  productNameAndStrength: string;
  signatory: string;
  /** The line under the signatory, e.g. "Director (PV)". */
  signatoryTitle: string;
  /** "Location Address: ..." under the letterhead. Empty omits the line. */
  locationAddress: string;
  /** Who submitted the PSUR, as the forwarding sentence names them. */
  mahName: string;
  criteria: MemoCriterion[];
  matrix: CiomsMatrix;
  totals: { epidemiology: number; effectiveness: number; adrs: number[] };
  /** Assessor-confirmed. Empty until confirmed. */
  bandLabel: string;
  benefitRiskVerdict: string;
  analysisOfMatrix: string;
  conclusion: string;
  /** True when the rubric in force was provisional. Printed on the memo. */
  provisionalRubricUsed: boolean;
}

export interface PsurFinding {
  id: string;
  category: "MISSING_SECTION" | "CONSISTENCY" | "NUMERICAL" | "SIGNAL" | "BENEFIT_RISK";
  severity: "HIGH" | "MEDIUM" | "LOW";
  section: string;
  description: string;
  evidence: string;
  /** Only ever populated for MISSING_SECTION / SIGNAL / BENEFIT_RISK —
   *  see PsurSuggestedSource. CONSISTENCY/NUMERICAL findings are about an
   *  internal contradiction to resolve, not missing external evidence, so
   *  they never carry one. */
  suggestedSource?: PsurSuggestedSource | undefined;
  /** Which of the 14 NAFDAC V4 template sections this finding belongs to
   *  — see PsurV4SectionId. Undefined when the model/rule engine couldn't
   *  confidently place it; never forced. */
  v4Section?: PsurV4SectionId | undefined;
  /** A richer, OPTIONAL classification layered on top of `category` —
   *  see PsurDeficiencyType. Never forced onto a finding the evidence
   *  doesn't clearly support. */
  deficiencyType?: PsurDeficiencyType | undefined;
  /** What the data or statement actually shows, in scientific terms. */
  scientificInterpretation?: string | undefined;
  /** The concrete next step suggested to the reviewer. */
  reviewerRecommendation?: string | undefined;
  /** How sure the AI is, given the text it could see. */
  confidence?: "HIGH" | "MEDIUM" | "LOW" | undefined;
  /** Which AI pass raised it: the completeness review or the critical
   *  scientific appraisal. Absent on older findings. */
  aiPass?: "COMPLETENESS" | "APPRAISAL" | undefined;
  assistGenerated: boolean;
  humanAssessment?: "ACCEPTED" | "DISMISSED" | null | undefined;
  /** Which engine produced this finding. Absent on findings generated
   *  before this distinction existed — treated as "rule". */
  source?: "ai" | "rule" | undefined;
  respondedBy?: string | undefined;
  respondedAt?: string | undefined;
  rationale?: string | undefined;
  /** Set once "Run Full Fix" has proposed a resolution for this finding,
   *  or an assessor resolved it with research (see researchResolution). */
  resolution?: string | undefined;
  resolved?: boolean | undefined;
  /**
   * An assessor resolved this gap with their own research — NAFDAC filling
   * a gap the MAH left, as NAFDAC's process expects of evaluators.
   *
   * The research itself lives once, as accepted memo evidence
   * (`evidenceId`); this records who resolved the finding and points at it.
   * Absent when the research is not filed in the memo (`criterion` unset).
   */
  researchResolution?:
    | {
        by: string;
        at: string;
        content: string;
        citation: string;
        criterion?: MemoCriterionId | undefined;
        evidenceId?: string | undefined;
        /** Where the research prints in the V4 evaluation report. */
        v4Field?: V4FieldId | undefined;
      }
    | undefined;
  /** Set when NAFDAC resolved the finding by correcting the form itself
   *  (a missing date, a figure from the submission) rather than with
   *  research: what was corrected, by whom, when. */
  formResolution?: { by: string; at: string; note: string } | undefined;
  /** The assessor's own decision on WHO must act on this finding,
   *  overriding the deterministic derivation in
   *  services/psur/finding-ownership.ts. The derivation is a defensible
   *  default, not a judgement the tool is entitled to make on the
   *  assessor's behalf: a reviewer may know, for instance, that a
   *  particular "incomplete information" gap is one they can close from
   *  VigiFlow without troubling the MAH, or conversely that a data
   *  discrepancy really does need the MAH to answer for it. Structurally
   *  separate from the derived value (never written back over it) and
   *  always attributed, so the exported documents can show that a human
   *  — not the rule — made this call. Same shape and intent as
   *  PsurScreeningResult.humanOverride. */
  actionOwnerOverride?:
    | {
        owner: "MAH" | "ASSESSOR";
        by: string;
        at: string;
        rationale: string;
      }
    | undefined;
}

export interface Signal {
  id: string;
  productId?: string | undefined;
  detectedAt?: string | undefined;
  createdAt?: string | undefined;
  reference: string;
  product: string;
  reaction: string;
  detectionMethod: string;
  detectionPeriod?: string;
  caseCount: number;
  statistic: { name: string; value: string; ci?: string | undefined }[];
  supportingCaseIds: string[];
  /** MONITOR: the administrator-side screen's "keep watching" decision. */
  status: "POTENTIAL" | "UNDER_REVIEW" | "CONFIRMED" | "REFUTED" | "MONITOR";
  reviewer?: string | null | undefined;
  rationale?: string | null | undefined;
  decidedAt?: string | null | undefined;
  /** Confirmation is not closure. Closure requires a separate documented decision. */
  closedAt?: string | undefined;
  closedBy?: string | undefined;
  closureRationale?: string | undefined;
  /** Present when this signal was raised from local literature screening
   *  (the weekly NAFDAC GVP surveillance duty) rather than from case-data
   *  disproportionality — the flagged article's provenance, so triage can
   *  happen without hunting down the original publication. */
  literature?:
    | {
        articleId: string;
        publication: string;
        headline: string;
        sourceUrl?: string | undefined;
        publicationDate: string;
        author: string;
        keywords: string[];
        contextSnippet: string;
        riskLevel: "HIGH" | "MODERATE" | "LOW" | "UNASSESSED";
        sourceType?: string | undefined;
        jurisdiction?: string | undefined;
        psurInclusionStatus?:
          | "PENDING_REVIEW"
          | "INCLUDE_IN_PSUR"
          | "EXCLUDE_FROM_PSUR"
          | "CONTEXTUAL_EVIDENCE"
          | undefined;
      }
    | undefined;
  /** "LINE_LIST": a decision recorded on the administrator-side signal
   *  screen over validated line lists. Kept out of the other side's Signal
   *  review page, which works from pv_cases. */
  source?: "LINE_LIST" | "DOCUMENT" | undefined;
  documentEvidence?: {
    candidateId: string;
    documentId: string;
    documentVersionId: string;
    pageNumber?: number | undefined;
    sectionReference?: string | undefined;
    reviewerNote: string;
  } | undefined;
  /** The screen's product|reaction key the decision belongs to. */
  screenKey?: string | undefined;
  /** The line-list cases behind the pair when the decision was recorded. */
  lineListCases?: { jobId: string; filename: string; row: number; caseId?: string | undefined }[];
  /** Reports in the screened pool when the decision was recorded. */
  poolSize?: number | undefined;
}

export interface Notification {
  id: string;
  type:
    | "CASE_ASSIGNED"
    | "SERIOUSNESS_MISMATCH"
    | "FOLLOW_UP_DUE"
    | "CASE_OVERDUE"
    | "CODING_REQUIRED"
    | "MANAGER_REVIEW"
    | "SIGNAL_REVIEW"
    | "PSUR_COMPLETE"
    | "LINELIST_FAILED"
    // The four handoffs in the NAFDAC assessment. Each one moves a report
    // from one person's desk to another's, and the person receiving it has
    // no other way of knowing it arrived.
    | "PSUR_SENT_FOR_SCIENTIFIC_REVIEW"
    | "PSUR_RETURNED_TO_MAH"
    | "PSUR_AWAITING_PEER_REVIEW"
    | "PSUR_PEER_REVIEW_COMPLETE";
  title: string;
  body: string;
  at: string;
  read: boolean;
  link?: string | undefined;
  /**
   * Who this is for. Absent means everyone in the organisation, which is
   * how every notification behaved before this existed and how the
   * case-handling ones still behave.
   *
   * Filtering happens on read rather than on write: one row is stored and
   * each person sees it or does not. That keeps the audit trail single —
   * "this handoff happened once" — rather than fanning one event out into a
   * row per recipient that could later disagree with itself.
   */
  audience?: Role[] | undefined;
}
