import { describe, it, expect } from "vitest";
import {
  selectApprovedDocumentInputs,
  mergeApprovedDocumentInputs,
} from "./document-inputs";
import { INPUTS } from "./template";
import registry from "@/shared/document-field-registry.json";
const record = {
  value: "Source evidence",
  scope: "PRODUCT" as const,
  reviewerId: "manager",
  approvedAt: "2026-12-18",
  proposalId: "p",
  documentId: "d",
  documentVersionId: "v",
  extractionId: "e",
  sourceField: "field",
};
describe("approved document draft inputs", () => {
  it("covers every extractable author input; master tables and full SmPC are entered from verified documents", () => {
    expect(
      registry
        .filter((target) => target.domain === "draft")
        .map((target) => target.path[0])
        .sort(),
    ).toEqual(
      Object.keys(INPUTS)
        .filter(
          (key) =>
            ![
              "compositionRows",
              "rsiSummaryRows",
              "annualExposureRows",
              "rsiReactionRows",
              "rsiFullText",
            ].includes(key),
        )
        .sort(),
    );
  });
  it("prefills approved product evidence and preserves its source selection", () => {
    const result = selectApprovedDocumentInputs(
      { documentDraftInputs: { indications: record } },
      "2019-01-30",
      "2024-01-30",
    );
    expect(result.inputs.indications).toBe("Source evidence");
    expect(result.evidence[0]?.documentVersionId).toBe("v");
  });
  it("uses period-specific evidence only for the exact inclusive source period", () => {
    const data = {
      documentDraftInputs: {
        exposureNigeriaInterval: {
          ...record,
          scope: "PERIOD",
          periodStart: "2019-01-31",
          periodEnd: "2024-01-30",
        },
      },
    };
    expect(
      selectApprovedDocumentInputs(data, "2019-01-30", "2024-01-30").inputs
        .exposureNigeriaInterval,
    ).toBe("Source evidence");
    expect(
      selectApprovedDocumentInputs(data, "2024-01-30", "2029-01-30").inputs,
    ).toEqual({});
  });
  it("ignores unsupported fields and evidence without manager approval", () => {
    expect(
      selectApprovedDocumentInputs(
        {
          documentDraftInputs: {
            indications: { ...record, reviewerId: "" },
            fake: record,
          },
        },
        "2024-01-01",
        "2025-01-01",
      ).inputs,
    ).toEqual({});
  });
  it("loads later approvals into an existing draft while retaining authored changes", () => {
    const approved = selectApprovedDocumentInputs(
      {
        documentDraftInputs: {
          indications: { ...record, value: "New approved indication" },
          mahName: { ...record, value: "Approved holder" },
          activeSubstance: { ...record, value: "Approved ingredients" },
        },
      },
      "2019-01-30",
      "2024-01-30",
    );
    const merged = mergeApprovedDocumentInputs(
      {
        indications: "Old imported indication",
        activeSubstance: "Author edited ingredients",
      },
      [
        {
          ...record,
          inputKey: "indications",
          value: "Old imported indication",
        },
      ],
      approved,
    );
    expect(merged.inputs.indications).toBe("New approved indication");
    expect(merged.inputs.mahName).toBe("Approved holder");
    expect(merged.inputs.activeSubstance).toBe("Author edited ingredients");
    expect(merged.skipped).toEqual(["activeSubstance"]);
    expect(
      merged.evidence.find((item) => item.inputKey === "indications")?.value,
    ).toBe("New approved indication");
  });
});
