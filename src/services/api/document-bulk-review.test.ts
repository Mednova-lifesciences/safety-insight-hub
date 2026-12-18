import { describe, it, expect } from "vitest";
import { buildBulkGroups, defaultsForBulk, bulkDecisions } from "./document-bulk-review";
import type { FieldProposal } from "./document-field-review";
function proposal(
  id: string,
  value: unknown,
  current: unknown = null,
  extra: Partial<FieldProposal> = {},
): FieldProposal {
  return {
    id,
    product_id: "p",
    document_id: "d" + id,
    document_version_id: "v" + id,
    target_key: "catalog.packSize",
    proposed_value: value,
    currentValue: current,
    source_quote: "Source",
    source_reference: null,
    page_number: null,
    period_start: null,
    period_end: null,
    review_status: "PENDING",
    applied_value: null,
    reviewer_id: null,
    reason: null,
    target: {
      key: "catalog.packSize",
      label: "Pack size",
      domain: "catalog",
      path: ["packSize"],
      valueType: "string",
      scope: "PRODUCT",
      description: "",
    },
    documentTitle: "Document " + id,
    ...extra,
  };
}
describe("bulk document decisions", () => {
  it("groups equivalent source values and approves one destination", () => {
    const groups = buildBulkGroups([proposal("a", "100 mL"), proposal("b", "100 mL")]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.options).toHaveLength(1);
    expect(bulkDecisions(groups, defaultsForBulk(groups), {})).toEqual([
      {
        proposal_id: "a",
        expected_current_value: null,
        equivalent_proposal_ids: ["b"],
        period_start: null,
        period_end: null,
      },
    ]);
  });
  it("requires a source choice when values disagree", () => {
    const groups = buildBulkGroups([proposal("a", "100 mL"), proposal("b", "200 mL")]);
    expect(groups[0]!.options).toHaveLength(2);
    expect(defaultsForBulk(groups)).toEqual({});
  });
  it("does not preselect replacement of newer saved information", () => {
    expect(defaultsForBulk(buildBulkGroups([proposal("a", "2024-01-30", "2027-11-01")]))).toEqual(
      {},
    );
  });
  it("treats false as an existing value", () => {
    expect(defaultsForBulk(buildBulkGroups([proposal("a", true, false)]))).toEqual({});
  });
  it("does not include already applied or rejected proposals", () => {
    expect(
      buildBulkGroups([
        proposal("a", "x", null, { review_status: "APPLIED" }),
        proposal("b", "x", null, { review_status: "REJECTED" }),
      ]),
    ).toEqual([]);
  });
  it("keeps equal narrative values from different periods separate", () => {
    const base = proposal("a", "No reports");
    const target = { ...base.target, domain: "draft", scope: "PERIOD" };
    const groups = buildBulkGroups([
      proposal("a", "No reports", null, {
        target,
        period_start: "2019-01-31",
        period_end: "2024-01-30",
      }),
      proposal("b", "No reports", null, {
        target,
        period_start: "2024-01-31",
        period_end: "2029-01-30",
      }),
    ]);
    expect(groups[0]!.options).toHaveLength(2);
  });
  it("requires dates before approving period-specific information", () => {
    const base = proposal("a", "Historical exposure");
    const groups = buildBulkGroups([
      { ...base, target: { ...base.target, domain: "draft", scope: "PERIOD" } },
    ]);
    expect(defaultsForBulk(groups)).toEqual({});
    expect(() => bulkDecisions(groups, { [base.target_key]: base.id }, {})).toThrow(
      /reporting period/,
    );
  });
  it("rejects reversed reporting dates", () => {
    const base = proposal("a", "Historical exposure");
    const groups = buildBulkGroups([
      { ...base, target: { ...base.target, domain: "draft", scope: "PERIOD" } },
    ]);
    expect(() =>
      bulkDecisions(
        groups,
        { [base.target_key]: base.id },
        { [base.target_key]: { start: "2024-01-31", end: "2019-01-30" } },
      ),
    ).toThrow(/reporting period/);
  });
});
