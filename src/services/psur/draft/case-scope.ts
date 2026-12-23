import type { CaseRecord, DraftFacts } from "./facts";

export const CASE_SCOPE_POLICY = "VALID_SUSPECTED_REPORTS_V1";
const present = (value: string | undefined) => {
  const text = value?.trim() ?? "";
  return (
    !!text &&
    !/^(unknown(?: reporter| patient)?|unspecified(?: product| reaction)?|not (?:stated|provided|known)|n\/?a|none|-|pending)$/i.test(
      text,
    )
  );
};

/** Minimum ICSR criteria, independent of closure, coding and causality. */
export function caseScopeIssues(c: CaseRecord): string[] {
  const issues: string[] = [];
  if (!present(c.reporter?.name) && !present(c.reporter?.contact))
    issues.push("Identifiable reporter missing");
  if (![c.patientIdentifier, c.patient?.identifier, c.patient?.age, c.patient?.sex].some(present))
    issues.push("Identifiable patient missing");
  if (!present(c.product) && !c.suspectProducts?.some((p) => present(p.reportedName)))
    issues.push("Suspect product missing");
  if (!present(c.reaction) && !c.reactions?.some((r) => present(r.reportedTerm)))
    issues.push("Suspected reaction missing");
  const date = c.receivedDate ?? "";
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    issues.push("Valid receipt date missing");
  return issues;
}

/** Existing snapshots must be refreshed before relying on the revised scope. */
export function hasLegacyCaseScope(facts: DraftFacts | undefined): boolean {
  return (
    !!facts &&
    facts.caseScopePolicy !== CASE_SCOPE_POLICY &&
    /manually included non-closed/.test(facts.source)
  );
}
