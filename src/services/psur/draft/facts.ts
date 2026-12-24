import type { CaseDetail, CaseSummary, Signal } from "@/types/pv";
import type { CatalogDrug } from "@/services/api/products";
import type { Registration } from "@/services/api/registrations";
import { describeIntake } from "@/services/api/intake-channel";
import { caseClusters } from "@/services/api/case-clusters";
import { CASE_SCOPE_POLICY, caseScopeIssues } from "./case-scope";

/**
 * Everything a PSUR draft takes from the safety database, computed here and
 * nowhere else: counts, tabulations, the line listing, late-breaking cases,
 * signals and clusters, the registration. No wording is generated and
 * nothing is estimated — if the records do not hold a fact, it is absent and
 * the draft says so. A snapshot is stored on the draft with `takenAt` so an
 * exported report can always be traced to the data behind it.
 */

export type CaseRecord = CaseSummary &
  Partial<
    Pick<
      CaseDetail,
      "suspectProducts" | "reactions" | "patient" | "reportedSeriousnessCriteria" | "reporter"
    >
  >;

export interface Tally {
  total: number;
  /** Cases whose reporter country is recorded as Nigeria. */
  nigerian: number;
  serious: number;
  nonSerious: number;
  unassessed: number;
  fatal: number;
}

export interface ReactionRow {
  /** MedDRA preferred term where the case has been coded, else the term as reported. */
  term: string;
  coded: boolean;
  /** Primary MedDRA system organ class, when the dictionary service resolved it. */
  soc?: string | undefined;
  interval: number;
  intervalSerious: number;
  cumulative: number;
  cumulativeSerious: number;
}

export interface LineListingRow {
  caseId: string;
  receivedDate: string;
  sex?: string | undefined;
  age?: string | undefined;
  reaction: string;
  coded: boolean;
  onsetDate?: string | undefined;
  seriousness: CaseSummary["seriousness"];
  criteria: string[];
  outcome: CaseSummary["outcome"];
  batch?: string | undefined;
  source: string;
}

export interface SignalFact {
  id?: string | undefined;
  reference?: string | undefined;
  reviewer?: string | undefined;
  detectedAt?: string | undefined;
  timing?: "IN_INTERVAL" | "PRE_EXISTING" | "AFTER_DLP" | "UNKNOWN" | undefined;
  sourceUrl?: string | undefined;
  sourceTitle?: string | undefined;
  publicationDate?: string | undefined;
  documentReference?: string | undefined;
  /** The product as the signal record names it. */
  product: string;
  /** Where the signal was detected. */
  origin: "Case data" | "Literature" | "Validated line list" | "Product document";
  reaction: string;
  status: Signal["status"];
  method: string;
  detectionPeriod?: string;
  caseCount: number;
  rationale?: string | undefined;
  decidedAt?: string | undefined;
  closedAt?: string | undefined;
  closedBy?: string | undefined;
  closureRationale?: string | undefined;
}

export interface LiteratureHit {
  publication: string;
  headline: string;
  date: string;
  risk: string;
  sourceUrl?: string | undefined;
  sourceType?: string | undefined;
  jurisdiction?: string | undefined;
  psurInclusionStatus?:
    "PENDING_REVIEW" | "INCLUDE_IN_PSUR" | "EXCLUDE_FROM_PSUR" | "CONTEXTUAL_EVIDENCE" | undefined;
  signalStatus?:
    | "NOT_ASSESSED"
    | "POTENTIAL"
    | "UNDER_ASSESSMENT"
    | "ACCEPTED"
    | "NOT_VALIDATED"
    | "MONITOR"
    | undefined;
}

export interface ClusterFact {
  kind: "BATCH" | "BRANCH";
  label: string;
  cases: number;
  from: string;
  to: string;
}

export interface DraftFacts {
  caseScopePolicy?: string;
  excludedCases?: { caseId: string; reasons: string[]; reviewed: boolean }[];
  takenAt: string;
  /** Plain statement of where these facts come from, printed with them. */
  source: string;
  product: Pick<CatalogDrug, "id" | "name" | "activeIngredient" | "strength" | "route" | "holder">;
  registration?:
    Pick<Registration, "registrationNumber" | "holder" | "issueDate" | "expiryDate"> | undefined;
  interval: Tally;
  cumulative: Tally;
  reactions: ReactionRow[];
  /** Interval cases whose reaction has not been coded to MedDRA yet. */
  uncodedInInterval: number;
  lineListing: LineListingRow[];
  lateBreaking: LineListingRow[];
  signals: SignalFact[];
  clusters: ClusterFact[];
  literature: LiteratureHit[];
  byChannel: { name: string; count: number }[];
}

const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();

/** A signal names this product when the product's name appears in it as a
 *  whole word ("paracetamol syrup" names Paracetamol; "paracetamolx" does
 *  not). Shown with the product as recorded, for the author to judge. */
export function namesProduct(signalProduct: string | undefined, drugName: string): boolean {
  const name = norm(drugName);
  if (!name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i").test(norm(signalProduct));
}

function signalDetectionDate(signal: Signal): string | undefined {
  const detected =
    signal.detectedAt?.slice(0, 10) || signal.detectionPeriod?.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (!detected || !/^\d{4}-\d{2}-\d{2}$/.test(detected)) return undefined;
  const parsed = new Date(`${detected}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === detected
    ? detected
    : undefined;
}

function signalTiming(
  signal: Signal,
  start: string,
  dlp: string,
): NonNullable<SignalFact["timing"]> {
  const detected = signalDetectionDate(signal);
  if (!detected) return "UNKNOWN";
  return detected > dlp ? "AFTER_DLP" : detected <= start ? "PRE_EXISTING" : "IN_INTERVAL";
}

export function isProductCase(c: CaseRecord, drug: Pick<CatalogDrug, "id" | "name">): boolean {
  if (c.productId) return c.productId === drug.id;
  return norm(c.product) === norm(drug.name);
}

function tally(cases: CaseRecord[]): Tally {
  return {
    total: cases.length,
    nigerian: cases.filter((c) => /nigeria/i.test(c.reporter?.country ?? "")).length,
    serious: cases.filter((c) => c.seriousness === "SERIOUS").length,
    nonSerious: cases.filter((c) => c.seriousness === "NON_SERIOUS").length,
    unassessed: cases.filter((c) => c.seriousness === "UNASSESSED").length,
    fatal: cases.filter((c) => c.outcome === "FATAL").length,
  };
}

function reactionsOf(c: CaseRecord, meddra?: MeddraLookup): { term: string; coded: boolean; soc?: string }[] {
  if (!c.reactions?.length) return [{ term: c.reaction, coded: false }];
  return c.reactions.map(r => {
    const coded = r.codedTerm?.dictionary === "MedDRA" ? r.codedTerm : undefined;
    const hit = coded?.code ? meddra?.get(coded.code) : undefined;
    return hit ? { term: hit.preferredTerm, coded: true, soc: hit.soc }
      : { term: coded?.term || r.reportedTerm, coded: !!coded };
  });
}
export type MeddraLookup = Map<string, { preferredTerm: string; soc: string }>;
export function codedReactionCodes(cases: CaseRecord[]): string[] {
  return [...new Set(cases.flatMap(c => (c.reactions ?? []).flatMap(r =>
    r.codedTerm?.dictionary === "MedDRA" && r.codedTerm.code ? [r.codedTerm.code] : [])))];
}

function lineRow(c: CaseRecord): LineListingRow {
  const rs = reactionsOf(c);
  return {
    caseId: c.id,
    receivedDate: c.receivedDate,
    sex: c.patient?.sex && c.patient.sex !== "UNKNOWN" ? c.patient.sex : undefined,
    age: c.patient?.age || undefined,
    reaction: rs.map(r=>r.term).join("; "),
    coded: rs.every(r=>r.coded),
    onsetDate: c.reactions?.[0]?.onsetDate || undefined,
    seriousness: c.seriousness,
    criteria: c.reportedSeriousnessCriteria ?? [],
    outcome: c.outcome,
    batch: c.suspectProducts?.[0]?.batchNumber || undefined,
    source: describeIntake(c),
  };
}

const byDate = (a: CaseRecord, b: CaseRecord) =>
  a.receivedDate.localeCompare(b.receivedDate) || a.id.localeCompare(b.id);

export function buildDraftFacts(input: {
  drug: CatalogDrug;
  periodStart: string;
  dlp: string;
  cases: CaseRecord[];
  manualCaseIds?: string[];
  excludedCaseIds?: string[];
  signals: Signal[];
  registrations: Registration[];
  organisation: string;
  /** Resolves coded LLTs to PT and primary SOC; without it rows stay as coded. */
  meddra?: MeddraLookup;
  now?: Date;
}): DraftFacts {
  const { drug, periodStart, dlp } = input;
  const now = input.now ?? new Date();
  const reviewedExclusions = new Set(input.excludedCaseIds ?? []);
  const matching = [...new Map(input.cases.filter(c => isProductCase(c, drug)).map(c => [c.id, c])).values()];
  const excludedCases = matching.flatMap(c => {
    const reviewed = reviewedExclusions.has(c.id);
    const reasons = caseScopeIssues(c);
    if (c.receivedDate > now.toISOString().slice(0, 10)) reasons.push("Receipt date is in the future");
    if (reviewed) reasons.push("Excluded by the PV Manager with a recorded rationale");
    return reasons.length ? [{ caseId: c.id, reasons, reviewed }] : [];
  });
  const excludedIds = new Set(excludedCases.map(c => c.caseId));
  const mine = matching.filter(c => !excludedIds.has(c.id)).sort(byDate);
  const cumulativeCases = mine.filter((c) => c.receivedDate <= dlp);
  const intervalCases = cumulativeCases.filter((c) => c.receivedDate > periodStart);
  const late = mine.filter((c) => c.receivedDate > dlp);
  const closedCaseCount = mine.filter((c) => c.workflowStep === "CLOSED").length;
  const openCaseCount = mine.filter((c) => c.workflowStep !== "CLOSED").length;

  const rows = new Map<string, ReactionRow>();
  for (const c of cumulativeCases) {
    const seen = new Set<string>();
    for (const r of reactionsOf(c, input.meddra)) {
    // Coded and uncoded rows stay apart: a MedDRA term and raw reported text
    // are not the same thing, even when they read alike.
    const key = `${r.coded ? "C" : "U"}:${norm(r.term)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const row = rows.get(key) ?? {
      term: r.term,
      coded: r.coded,
      ...(r.soc ? { soc: r.soc } : {}),
      interval: 0,
      intervalSerious: 0,
      cumulative: 0,
      cumulativeSerious: 0,
    };
    // As recorded, so the table agrees with the counts in the text; a fatal
    // case recorded as non-serious is raised by the pre-submission check.
    const serious = c.seriousness === "SERIOUS";
    row.cumulative++;
    if (serious) row.cumulativeSerious++;
    if (c.receivedDate > periodStart) {
      row.interval++;
      if (serious) row.intervalSerious++;
    }
    rows.set(key, row);
    }
  }

  const reg = input.registrations.find(
    (r) =>
      r.status === "ACTIVE" && (r.productId ? r.productId === drug.id : norm(r.productName) === norm(drug.name)),
  );

  const productSignals = input.signals.filter(
    (s) =>
      (s.productId ? s.productId === drug.id : namesProduct(s.product, drug.name)),
  );

  const channels = new Map<string, number>();
  intervalCases.forEach((c) => {
    const k = describeIntake(c);
    channels.set(k, (channels.get(k) ?? 0) + 1);
  });

  return {
    caseScopePolicy: CASE_SCOPE_POLICY,
    excludedCases,
    takenAt: now.toISOString(),
    source:
      `${input.organisation} safety database (MedNova PV Assist): cases for ${drug.name}; ` +
      `${closedCaseCount} closed and ${openCaseCount} open valid suspected case(s); ` +
      `${excludedCases.length} excluded record(s), retained for reconciliation. ` +
      "Case closure and confirmed causality are not prerequisites for inclusion; suspected reports do not establish a new risk.",
    product: {
      id: drug.id,
      name: drug.name,
      activeIngredient: drug.activeIngredient,
      strength: drug.strength,
      route: drug.route,
      holder: drug.holder,
    },
    registration: reg
      ? {
          registrationNumber: reg.registrationNumber,
          holder: reg.holder,
          issueDate: reg.issueDate,
          expiryDate: reg.expiryDate,
        }
      : undefined,
    interval: tally(intervalCases),
    cumulative: tally(cumulativeCases),
    reactions: [...rows.values()].sort(
      (a, b) =>
        b.interval - a.interval || b.cumulative - a.cumulative || a.term.localeCompare(b.term),
    ),
    uncodedInInterval: intervalCases.filter((c) => reactionsOf(c).some(r => !r.coded)).length,
    lineListing: intervalCases.map(lineRow),
    lateBreaking: late.map(lineRow),
    signals: productSignals.map((s) => ({
      id: s.id,
      reference: s.reference,
      reviewer: s.reviewer ?? undefined,
      detectedAt: signalDetectionDate(s),
      timing: signalTiming(s, periodStart, dlp),
      sourceUrl: s.literature?.sourceUrl,
      sourceTitle:
        s.literature && (s.literature.psurInclusionStatus === "INCLUDE_IN_PSUR" || s.literature.psurInclusionStatus === "CONTEXTUAL_EVIDENCE")
          ? s.literature.headline : undefined,
      publicationDate: s.literature?.publicationDate,
      documentReference: s.documentEvidence ? [`Document ${s.documentEvidence.documentId}`, `Version ${s.documentEvidence.documentVersionId}`, s.documentEvidence.pageNumber ? `Page ${s.documentEvidence.pageNumber}` : "", s.documentEvidence.sectionReference, `Promotion note: ${s.documentEvidence.reviewerNote}`].filter(Boolean).join(" | ") : undefined,
      product: s.product,
      origin: s.literature ? ("Literature" as const) : s.source === "LINE_LIST" ? ("Validated line list" as const) : s.source === "DOCUMENT" ? ("Product document" as const) : ("Case data" as const),
      reaction: s.reaction,
      status: s.status,
      method: s.detectionMethod,
      detectionPeriod: s.detectionPeriod?.trim() || "Not recorded",
      caseCount: s.caseCount,
      rationale: s.rationale ?? undefined,
      decidedAt: s.decidedAt ?? undefined,
      closedAt: s.closedAt,
      closedBy: s.closedBy,
      closureRationale: s.closureRationale,
    })),
    clusters: caseClusters(intervalCases, false).map((f) => ({
      kind: f.kind === "BATCH" ? "BATCH" : "BRANCH",
      label: f.label,
      cases: f.cases.length,
      from: f.from,
      to: f.to,
    })),
    literature: productSignals
      .filter((s) => s.literature)
      .filter((s) => {
        const inclusion = s.literature!.psurInclusionStatus;
        return (
          inclusion === undefined ||
          inclusion === "INCLUDE_IN_PSUR" ||
          inclusion === "CONTEXTUAL_EVIDENCE"
        );
      })
      .map((s) => ({
        publication: s.literature!.publication,
        headline: s.literature!.headline,
        date: s.literature!.publicationDate,
        risk: s.literature!.riskLevel,
        sourceUrl: s.literature!.sourceUrl,
        sourceType: s.literature!.sourceType,
        jurisdiction: s.literature!.jurisdiction,
        psurInclusionStatus: s.literature!.psurInclusionStatus,
        signalStatus:
          s.status === "CONFIRMED"
            ? "ACCEPTED"
            : s.status === "REFUTED"
              ? "NOT_VALIDATED"
              : s.status === "MONITOR"
                ? "MONITOR"
                : s.status === "UNDER_REVIEW"
                  ? "UNDER_ASSESSMENT"
                  : "POTENTIAL",
      })),
    byChannel: [...channels.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}
