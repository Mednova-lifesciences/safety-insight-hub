import { beforeEach, describe, expect, it, vi } from "vitest";

/** One stored case, with the update semantics the service relies on: a write
 *  lands only when the version still matches. */
const store = vi.hoisted(() => ({
  row: { data: {} as Record<string, unknown>, updated_at: "v1" },
  rpc: { data: null as unknown, error: null as unknown },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async () => store.rpc,
    from: (table: string) => ({
      select: () => ({
        eq: () =>
          table === "pv_cases"
            ? { maybeSingle: async () => ({ data: structuredClone(store.row), error: null }) }
            : Promise.resolve({ data: [], error: null }),
      }),
      insert: async () => ({ error: null }),
      update: (patch: { data: Record<string, unknown> }) => {
        const filters: Record<string, string> = {};
        const chain = {
          eq: (key: string, value: string) => ((filters[key] = value), chain),
          select: () => chain,
          maybeSingle: async () => {
            if (filters["updated_at"] !== store.row.updated_at) return { data: null, error: null };
            store.row = { data: patch.data, updated_at: `${store.row.updated_at}+` };
            return { data: { updated_at: store.row.updated_at }, error: null };
          },
        };
        return chain;
      },
    }),
  },
}));
vi.mock("./db", async (original) => ({
  ...(await original<typeof import("./db")>()),
  recordAudit: async () => undefined,
  pushNotification: async () => undefined,
}));

import { CASE_CHANGED, cases, saveCase, unassessedPairs, uncodedReactions } from "./cases";

const code = { term: "Rash", code: "10037844", dictionary: "MedDRA", dictionaryVersion: "29.1" };
beforeEach(() => {
  store.row = {
    updated_at: "v1",
    data: {
      id: "MN-1",
      workflowStep: "TRIAGE",
      narrative: "original",
      patient: {},
      reporter: {},
      suspectProducts: [{ reportedName: "Amoxil", codedTerm: code }],
      reactions: [{ reportedTerm: "Rash", outcome: "UNKNOWN", codedTerm: code }],
    },
  };
  store.rpc = { data: null, error: null };
});

const resubmit = (term: string) =>
  cases.updateAndResubmit(
    "MN-1",
    { patient: {}, reporter: {}, product: {}, reaction: { reportedTerm: term }, narrative: "n" },
    "follow-up",
    "v1",
  );

describe("saving a case that someone else has changed", () => {
  it("refuses an edit opened on an older version and keeps the newer text", async () => {
    await cases.updateNarrative("MN-1", "first editor", "v1");
    await expect(cases.updateNarrative("MN-1", "second editor", "v1")).rejects.toThrow(
      CASE_CHANGED,
    );
    expect(store.row.data["narrative"]).toBe("first editor");
  });
  it("refuses a write that loses the race after reading", async () => {
    const read = await cases.get("MN-1");
    store.row.updated_at = "v2";
    await expect(saveCase(read)).rejects.toThrow(CASE_CHANGED);
  });
  it("refuses to advance from a step the case has already left", async () => {
    await expect(cases.advanceWorkflow("MN-1", "INTAKE", "TRIAGE", "r")).rejects.toThrow(
      CASE_CHANGED,
    );
  });
  it("allows consecutive edits and never stores the version in the case", async () => {
    const saved = await cases.updateNarrative("MN-1", "one", "v1");
    await cases.updateNarrative("MN-1", "two", saved.version);
    expect(store.row.data["narrative"]).toBe("two");
    expect(store.row.data).not.toHaveProperty("version");
  });
});

describe("coding", () => {
  it("lists reactions without an accepted code", async () => {
    const c = await cases.get("MN-1");
    expect(uncodedReactions(c)).toEqual([]);
    const reactions = [
      ...c.reactions,
      { ...c.reactions[0]!, reportedTerm: "Nausea", codedTerm: null },
      { ...c.reactions[0]!, reportedTerm: "Fever", codedTerm: { ...code, code: "AI-SUGGESTED" } },
    ] as typeof c.reactions;
    expect(uncodedReactions({ reactions })).toEqual(["Nausea", "Fever"]);
  });
  it("drops the old code when the reaction's wording changes", async () => {
    const saved = await resubmit("Severe swelling");
    expect(saved.reactions[0]!.codedTerm).toBeNull();
    expect(saved.suspectProducts[0]!.codedTerm).toEqual(code);
  });
  it("keeps the code when the wording is unchanged", async () => {
    expect((await resubmit("Rash")).reactions[0]!.codedTerm).toEqual(code);
  });
});

describe("causality", () => {
  const judged = (product: string, reaction: string) => ({
    product,
    reaction,
    category: "POSSIBLE" as const,
    rationale: "Plausible timing",
    assessedBy: "A",
    assessedAt: "2026-12-28",
  });
  it("needs every suspect drug and reaction, and a new judgement when wording changes", async () => {
    const c = await cases.get("MN-1");
    const two = { ...c, suspectProducts: [...c.suspectProducts, { reportedName: "Panadol" }] };
    expect(unassessedPairs({ ...two, causality: [judged("Amoxil", "Rash")] })).toEqual([
      { product: "Panadol", reaction: "Rash" },
    ]);
    expect(unassessedPairs({ ...c, causality: [judged("Amoxil", "Fever")] })).toHaveLength(1);
    expect(unassessedPairs({ ...c, causality: [judged("Amoxil", "Rash")] })).toEqual([]);
  });
  it("is cleared when a case is corrected and resubmitted", async () => {
    store.row.data["causality"] = [judged("Amoxil", "Rash")];
    expect((await resubmit("Rash")).causality).toBeUndefined();
    expect(store.row.data).not.toHaveProperty("causality");
  });
});

describe("closing", () => {
  it("reports each outcome from the database", async () => {
    store.rpc = { data: { status: "INCORRECT_PASSWORD" }, error: null };
    await expect(cases.close("MN-1", "r", "x")).rejects.toThrow(/Incorrect password/);
    store.rpc = { data: { status: "TOO_MANY_ATTEMPTS" }, error: null };
    await expect(cases.close("MN-1", "r", "x")).rejects.toThrow(/15 minutes/);
    store.rpc = { data: null, error: { message: "Code every reaction first" } };
    await expect(cases.close("MN-1", "r", "x")).rejects.toThrow(/Code every reaction/);
    store.rpc = { data: { status: "CLOSED" }, error: null };
    await expect(cases.close("MN-1", "r", "x")).resolves.toBeUndefined();
  });
});
