import type { FieldProposal } from "./document-field-review";

export interface BulkOption {
  id: string;
  proposals: FieldProposal[];
}
export interface BulkGroup {
  key: string;
  label: string;
  domain: string;
  options: BulkOption[];
  currentValue: unknown;
}
export function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}
export function hasSavedValue(value: unknown): boolean {
  return value != null && value !== "" && !(Array.isArray(value) && value.length === 0);
}
export function periodRequired(proposal: FieldProposal): boolean {
  return proposal.target.domain === "draft" && proposal.target.scope === "PERIOD";
}
export function buildBulkGroups(proposals: FieldProposal[]): BulkGroup[] {
  const groups = new Map<string, BulkGroup>();
  for (const proposal of proposals.filter((item) => item.review_status === "PENDING")) {
    let group = groups.get(proposal.target_key);
    if (!group) {
      group = {
        key: proposal.target_key,
        label: proposal.target.label,
        domain: proposal.target.domain,
        currentValue: proposal.currentValue,
        options: [],
      };
      groups.set(group.key, group);
    }
    const option = group.options.find(
      (candidate) =>
        sameValue(candidate.proposals[0]!.proposed_value, proposal.proposed_value) &&
        (!periodRequired(proposal) ||
          (candidate.proposals[0]!.period_start === proposal.period_start &&
            candidate.proposals[0]!.period_end === proposal.period_end)),
    );
    if (option) option.proposals.push(proposal);
    else group.options.push({ id: proposal.id, proposals: [proposal] });
  }
  return [...groups.values()];
}
export function defaultsForBulk(groups: BulkGroup[]): Record<string, string> {
  return Object.fromEntries(
    groups
      .filter((group) => group.options.length === 1)
      .filter((group) => {
        const proposal = group.options[0]!.proposals[0]!;
        return (
          (!hasSavedValue(group.currentValue) ||
            sameValue(group.currentValue, proposal.proposed_value)) &&
          (!periodRequired(proposal) || (!!proposal.period_start && !!proposal.period_end))
        );
      })
      .map((group) => [group.key, group.options[0]!.id]),
  );
}
export interface BulkDecision {
  proposal_id: string;
  expected_current_value: unknown;
  equivalent_proposal_ids: string[];
  period_start: string | null;
  period_end: string | null;
}
export function bulkDecisions(
  groups: BulkGroup[],
  selected: Record<string, string>,
  periods: Record<string, { start: string; end: string }>,
): BulkDecision[] {
  return groups.flatMap((group) => {
    const option = group.options.find((candidate) => candidate.id === selected[group.key]);
    if (!option) return [];
    const proposal = option.proposals[0]!;
    const start = proposal.period_start || periods[group.key]?.start || null;
    const end = proposal.period_end || periods[group.key]?.end || null;
    if (periodRequired(proposal) && (!start || !end || start > end))
      throw new Error(`Confirm the evidence reporting period for ${group.label}.`);
    return [
      {
        proposal_id: proposal.id,
        expected_current_value: group.currentValue ?? null,
        equivalent_proposal_ids: option.proposals.slice(1).map((item) => item.id),
        period_start: periodRequired(proposal) ? start : null,
        period_end: periodRequired(proposal) ? end : null,
      },
    ];
  });
}
