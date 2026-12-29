import type { EvidenceRecord } from "../../api/monitoring";
import type { ApprovedExternalEvidence, PsurDraft } from "./drafts";
import type { DraftSectionId } from "./template";

const TECHNICAL = /\b(surfactants?|cataly\w*|soil|wastewater|demulsif\w*|nanofiber\w*|fabrication|electrolyte|concrete|fertiliz\w*|quantum|corrosion|dust|hydrogen evolution)\b/i;
const BARE_SALT = /^(?:(?:di)?hydrochloride|hydrobromide|besylate|besilate|mesylate|mesilate|maleate|fumarate|tartrate|succinate|phosphate|sulfate|sulphate|acetate|citrate|nitrate|sodium|potassium|calcium|magnesium|\w*hydrate)$/i;
const CLINICAL = /\b(patients?|clinical trial|human subjects|drug safety|adverse reactions?|poisoning|occupational exposure|toxicity in humans)\b/i;

/** Also screens historical runs created before backend relevance filtering was enabled. */
export function isScreenableEvidence(record: EvidenceRecord): boolean {
  if (record.is_demo || record.match_class === "IRRELEVANT" || record.match_class === "UNCERTAIN") return false;
  // Old classifiers accepted short acronyms and unqualified manufacturer
  // matches; these do not establish medicinal product identity.
  if (record.match_reason && /(?:matched:|identity matched:)\s*[A-Za-z0-9]{1,3}\.?$/i.test(record.match_reason)) return false;
  const text = [record.title, record.abstract, record.content].filter(Boolean).join(" ");
  if (record.source_type === "SCIENTIFIC_LITERATURE" && /\b(?:quaternary|didecyl|dimethyl|trimethyl|triethanol|quaterniz\w*|benzalkonium)[^.;]{0,90}\bammonium chloride\b|\bammonium chloride\b[^.;]{0,60}\b(?:anionite|ion exchange resin)\b/i.test(record.title)) return false;
  if (record.source_type === "SCIENTIFIC_LITERATURE" && TECHNICAL.test(text) && !CLINICAL.test(text)) return false;
  // Legacy records may have been accepted because the abstract merely mentioned an ingredient.
  // Keep human decisions and associated signals; apply the stricter screen to unreviewed records.
  if (record.source_type === "SCIENTIFIC_LITERATURE" && record.match_class === "STRONG_POTENTIAL" &&
      !isCentralApproval(record) && !record.signal_id && !record.signal_reference) {
    const reason = record.match_reason?.match(/(?:active substance|ingredient)s? matched:\s*([^.]*)/i)?.[1];
    const identifiers = (reason || record.matched_identifier || "").split(/[,;]+/).map(term => term.trim().toLowerCase().replace(/\s+(hydrochloride|hydrobromide)$/, "")).filter(term => term.length >= 4);
    // Runs saved before salts were ignored matched other medicines on "Hydrochloride" alone.
    if (identifiers.length && identifiers.every(term => BARE_SALT.test(term))) return false;
    if (identifiers.length && !identifiers.some(term => record.title.toLowerCase().includes(term)) &&
        !/\b(overdose|toxic\w*|poison\w*|antihistamin\w*|adverse|misuse|drug safety|drug utilization|drug utilisation|pharmacovigilance)\b/i.test(record.title)) return false;
  }
  return true;
}

export function isCentralApproval(record: EvidenceRecord): boolean {
  if (record.screening_status === "EXCLUDED_FROM_PSUR") return false;
  if (record.screening_status === "INCLUDED_IN_PSUR") return true;
  if (record.psur_inclusion_status === "EXCLUDE_FROM_PSUR") return false;
  return record.psur_inclusion_status === "INCLUDE_IN_PSUR" ||
    record.psur_inclusion_status === "CONTEXTUAL_EVIDENCE";
}

/** Date intervals retain the precision of the published source; no day is invented. */
function dateBounds(value: string): [string, string] | undefined {
  const raw = value.trim().replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  const normalized = raw.replace(/^(\d{4})-([A-Za-z]{3})(?:-(\d{1,2}))?$/, (_, year: string, month: string, day?: string) => {
    const index = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(month.toLowerCase());
    return index < 0 ? raw : year + "-" + String(index + 1).padStart(2, "0") + (day ? "-" + day.padStart(2, "0") : "");
  });
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T.*)?)?)?$/.exec(normalized);
  if (!match) return undefined;
  const [, y, m, d] = match;
  if (!y) return undefined;
  if (!m) return [y + "-01-01", y + "-12-31"];
  const month = Number(m);
  if (month < 1 || month > 12) return undefined;
  if (!d) {
    const last = new Date(Date.UTC(Number(y), month, 0)).getUTCDate();
    return [y + "-" + m + "-01", y + "-" + m + "-" + String(last).padStart(2, "0")];
  }
  const day = y + "-" + m + "-" + d;
  const dt = new Date(day + "T00:00:00Z");
  if (Number.isNaN(dt.valueOf()) || dt.toISOString().slice(0, 10) !== day) return undefined;
  return [day, day];
}
/** Historical records outside the selected publication window stay in the audit history. */
export function matchesPublicationWindow(record: EvidenceRecord, from?: string, to?: string): boolean {
  const bounds = dateBounds(record.publication_date ?? "");
  if (!bounds) return true; // Unknown date is visible for manual review, never automatically included.
  return (!from || bounds[1] >= from) && (!to || bounds[0] <= to);
}
export function evidenceSection(record: EvidenceRecord, draft: Pick<PsurDraft, "periodStart" | "dlp">, today = new Date().toISOString().slice(0, 10)): "S11" | "S14" | undefined {
  const bounds = dateBounds(record.publication_date ?? "");
  if (!bounds) return undefined;
  const [earliest, latest] = bounds;
  if (earliest > draft.periodStart && latest <= draft.dlp) return "S11";
  if (earliest > draft.dlp && latest <= today) return "S14";
  return undefined;
}

export function centralEvidenceForDraft(draft: PsurDraft, evidence: EvidenceRecord[]): ApprovedExternalEvidence[] {
  // Draft-specific human selections are retained. Central-origin selections
  // are replaced when a reviewer withdraws the central approval.
  const byId = new Map((draft.approvedExternalEvidence ?? []).filter(
    item => item.selectionOrigin !== "LITERATURE_MONITORING",
  ).map(item => [item.internalId, item]));
  for (const record of evidence) {
    if (!isScreenableEvidence(record) || !isCentralApproval(record)) continue;
    const section = evidenceSection(record, draft);
    if (!section || byId.has(record.internal_id)) continue;
    const psurSections: DraftSectionId[] = [section];
    byId.set(record.internal_id, {
      internalId: record.internal_id, title: record.title, sourceName: record.source_name,
      sourceType: record.source_type, evidenceClass: record.evidence_class,
      jurisdiction: record.jurisdiction, publicationDate: record.publication_date ?? null,
      retrievedAt: record.retrieved_at, originalUrl: record.original_url,
      doi: record.doi ?? null, pmid: record.pmid ?? null, abstract: record.abstract ?? null,
      psurSections, signalStatus: record.signal_status,
      reviewer: record.reviewed_by ?? "Literature reviewer (name not recorded)",
      approvedAt: record.reviewed_at ?? "Not recorded",
      selectionOrigin: "LITERATURE_MONITORING",
      inclusionStatus: record.psur_inclusion_status === "CONTEXTUAL_EVIDENCE" ? "CONTEXTUAL_EVIDENCE" : "INCLUDE_IN_PSUR",
    });
  }
  return [...byId.values()];
}

export function evidenceForSection(records: EvidenceRecord[], draft: Pick<PsurDraft, "periodStart" | "dlp">, section: DraftSectionId): EvidenceRecord[] {
  return records.filter(record => {
    if (!isScreenableEvidence(record)) return false;
    const destination = evidenceSection(record, draft);
    // Unknown or incomplete dates require an explicit report-specific decision.
    if (destination === section) return true;
    if (destination) return false;
    const bounds = dateBounds(record.publication_date ?? "");
    // Unknown dates and imprecise dates overlapping a boundary require review.
    // Definitely outside the period must never be presented as in-interval.
    if (!bounds) return section === "S11";
    const [earliest, latest] = bounds;
    return section === "S11" && earliest <= draft.dlp && latest > draft.periodStart;
  });
}
