import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PsurDraft } from "./draft/drafts";

const readiness = vi.hoisted(() => ({ byId: {} as Record<string, unknown> }));
vi.mock("./draft/status", () => ({
  draftReadiness: (d: { id: string }) => readiness.byId[d.id],
}));
import { draftForPeriod, draftProblem, submissionBlock } from "./submission-readiness";

const draft = (id: string, productId = "p", dlp = "2026-11-30") =>
  ({ id, productId, dlp }) as PsurDraft;
beforeEach(() => {
  readiness.byId = {
    empty: { cleanAllowed: false, done: 0, total: 23, blocking: ["S1"] },
    done: { cleanAllowed: true, done: 23, total: 23, blocking: [] },
    unreviewed: { cleanAllowed: false, done: 23, total: 23, blocking: [] },
  };
});
const none = { confirmed: false, reason: "" };

describe("recording a PSUR submission", () => {
  it("is blocked without a finished draft", () => {
    expect(draftProblem(undefined)).toMatch(/no PSUR draft/);
    expect(draftProblem(draft("empty"))).toMatch(/0 of 23/);
    expect(draftProblem(draft("unreviewed"))).toMatch(/need review/);
    expect(submissionBlock(draftProblem(draft("empty")), none)).toMatch(/0 of 23/);
  });
  it("is allowed with a finished draft", () => {
    expect(submissionBlock(draftProblem(draft("done")), none)).toBeNull();
  });
  it("needs a real reason when the PSUR was prepared outside the app", () => {
    expect(submissionBlock("x", { confirmed: true, reason: "  short " })).toMatch(/how this PSUR/);
    expect(submissionBlock("x", { confirmed: false, reason: "A full explanation" })).toBe("x");
    expect(
      submissionBlock("x", { confirmed: true, reason: "Written by our consultant, filed in QMS" }),
    ).toBeNull();
  });
  it("looks only at this product and period, preferring a finished draft", () => {
    const drafts = [
      draft("empty"),
      draft("done"),
      draft("done", "other"),
      draft("done", "p", "2025-11-30"),
    ];
    expect(draftForPeriod(drafts, "p", "2026-11-30")?.id).toBe("done");
    expect(draftForPeriod(drafts, "p", "2024-11-30")).toBeUndefined();
  });
});
