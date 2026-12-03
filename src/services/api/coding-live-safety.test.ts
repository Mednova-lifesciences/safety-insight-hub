import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./client", () => ({
  apiRequest: vi.fn(),
  isApiConfigured: vi.fn(() => true),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: vi.fn() },
}));
vi.mock("./ai", () => ({ ai: { coding: { suggest: vi.fn() } } }));

import { apiRequest } from "./client";
import { supabase } from "@/integrations/supabase/client";
import { ai } from "./ai";
import { coding } from "./coding";

describe("connected coding safety", () => {
  beforeEach(() => vi.clearAllMocks());

  it("surfaces a MedDRA service outage instead of falling back to demo or AI", async () => {
    vi.mocked(apiRequest).mockRejectedValueOnce(new Error("MedDRA service returned 502"));
    await expect(coding.searchDictionary("MedDRA", "Pyrexia")).rejects.toThrow(
      "MedDRA service returned 502",
    );
    expect(supabase.from).not.toHaveBeenCalled();
    expect(ai.coding.suggest).not.toHaveBeenCalled();
  });

  it("does not expose demo WHODrug entries as production search results", async () => {
    const query = { limit: vi.fn().mockResolvedValue({
      data: [{
        id: "demo-1", dictionary: "WHODrug", dictionary_version: "DEMO-WHODrug-sample",
        kind: "DRUG", term: "Paracetamol", code: "WD-0001", synonyms: [],
      }], error: null,
    }) };
    const withIlike = { ilike: vi.fn().mockReturnValue(query) };
    const withEq = { eq: vi.fn().mockReturnValue(withIlike) };
    vi.mocked(supabase.from).mockReturnValue({ select: vi.fn().mockReturnValue(withEq) } as never);
    vi.mocked(ai.coding.suggest).mockResolvedValueOnce({ ai_used: false, candidates: [] } as never);
    expect(await coding.searchDictionary("WHODrug", "Paracetamol")).toEqual([]);
  });
});
