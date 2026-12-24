import { beforeEach, describe, expect, it, vi } from "vitest";
const { from, audit } = vi.hoisted(() => ({ from: vi.fn(), audit: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));
vi.mock("@/services/api/db", () => ({ toJson: (value: unknown) => value, recordAudit: audit }));
import { psurDrafts } from "./drafts";

const source = {
  value: "Approved indication",
  scope: "PRODUCT",
  reviewerId: "manager",
  approvedAt: "2026-12-19",
  sourceField: "draft.indications",
  proposalId: "p",
  documentId: "d",
  documentVersionId: "v",
  extractionId: "e",
};
let draft: Record<string, unknown>;
let product: Record<string, unknown>;
let saved: { data: Record<string, unknown> } | undefined;
let concurrent: boolean;
let filters: unknown[][];
beforeEach(() => {
  vi.clearAllMocks();
  saved = undefined;
  concurrent = false;
  filters = [];
  draft = {
    formatVersion: 2,
    productId: "product",
    periodStart: "2019-01-30",
    dlp: "2024-01-30",
    status: "DRAFT",
    inputs: {},
    sections: { S1: { reviewed: { by: "reviewer", at: "yesterday" } } },
    updatedAt: "old",
    evidenceSnapshot: { immutableHash: "old" },
  };
  product = { documentDraftInputs: { indications: source } };
  from.mockImplementation((table: string) => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ error: null, data: { id: "draft", data: draft, updated_at: "database-timestamp" } }),
        single: async () => ({
          error: null,
          data:
            table === "pv_products"
              ? { data: product }
              : { id: "draft", data: draft, updated_at: "database-timestamp" },
        }),
      }),
    }),
    update: (value: typeof saved) => {
      saved = value;
      const query = {
        eq: (...args: unknown[]) => {
          filters.push(args);
          return query;
        },
        select: async () => ({ error: null, data: concurrent ? [] : [{ id: "draft" }] }),
      };
      return query;
    },
  }));
});
describe("refreshing approved document fields in saved drafts", () => {
  it("records reviewed case exclusions and invalidates the old snapshot and review marks", async () => {
    draft["sections"] = { S6: { reviewed: { by: "Reviewer", at: "yesterday" } } };
    const loaded = await psurDrafts.get("draft");
    const next = await psurDrafts.setExcludedCaseIds(loaded, ["duplicate", "duplicate"], "Duplicate of retained case");
    expect(next.excludedCaseIds).toEqual(["duplicate"]);
    expect(next.caseExclusionReason).toBe("Duplicate of retained case");
    expect(next.facts).toBeUndefined();
    expect(next.evidenceSnapshot).toBeUndefined();
    expect(next.sections.S6?.reviewed).toBeUndefined();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "PSUR_DRAFT_CASE_SCOPE_UPDATED", newValue: "Excluded case IDs: duplicate",
      reason: "Duplicate of retained case",
    }));
    expect(filters).toContainEqual(["updated_at", "database-timestamp"]);
  });
  it("refuses undocumented exclusions and changes to a draft already sent to QC", async () => {
    const loaded = await psurDrafts.get("draft");
    await expect(psurDrafts.setExcludedCaseIds(loaded, ["case"], "")).rejects.toThrow(/reason/);
    await expect(psurDrafts.setExcludedCaseIds({ ...loaded, status: "SENT_TO_QC" }, [], "")).rejects.toThrow(/editable draft/);
    expect(saved).toBeUndefined();
  });
  it("saves imports with provenance, clears affected review marks and checks the database timestamp", async () => {
    const result = await psurDrafts.loadApprovedInputs("draft");
    expect(result.draft.inputs.indications).toBe(source.value);
    expect(result.draft.documentEvidence?.[0]?.documentVersionId).toBe("v");
    expect(result.draft.sections.S1?.reviewed).toBeUndefined();
    expect(result.draft.evidenceSnapshot).toBeUndefined();
    expect(filters).toContainEqual(["updated_at", "database-timestamp"]);
    expect(audit).toHaveBeenCalledOnce();
  });
  it("preserves authored text and reports the skipped field", async () => {
    draft["inputs"] = { indications: "Author's deliberate revision" };
    const result = await psurDrafts.loadApprovedInputs("draft");
    expect(result.draft.inputs.indications).toBe("Author's deliberate revision");
    expect(result.skipped).toEqual(["indications"]);
    expect(saved).toBeUndefined();
  });
  it("excludes evidence from a different report period", async () => {
    product = {
      documentDraftInputs: {
        exposureNigeriaInterval: {
          ...source,
          scope: "PERIOD",
          periodStart: "2024-01-31",
          periodEnd: "2029-01-30",
        },
      },
    };
    expect((await psurDrafts.loadApprovedInputs("draft")).changed).toEqual([]);
    expect(saved).toBeUndefined();
  });
  it("rejects a concurrent update instead of overwriting the saved draft", async () => {
    concurrent = true;
    await expect(psurDrafts.loadApprovedInputs("draft")).rejects.toThrow("changed during loading");
    expect(audit).not.toHaveBeenCalled();
  });
  it("does not modify a draft already sent for review", async () => {
    draft["status"] = "SENT_TO_QC";
    await expect(psurDrafts.loadApprovedInputs("draft")).rejects.toThrow("in progress");
    expect(saved).toBeUndefined();
  });
});
