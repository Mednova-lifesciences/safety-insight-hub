import { expect, it } from "vitest";
import { canAcceptCoding } from "./coding-target";
it("requires a dictionary code and version even on legacy candidates", () => {
  const candidate = { matchType: "EXACT", code: "1234", dictionaryVersion: "28.0" };
  expect(canAcceptCoding(candidate)).toBe(true);
  for (const patch of [
    { code: "" },
    { dictionaryVersion: "DEMO-WHODrug" },
    { code: "AI-SUGGESTED" },
    { dictionaryVersion: "" },
    { matchType: "AI_SUGGESTED" },
  ])
    expect(canAcceptCoding({ ...candidate, ...patch })).toBe(false);
});
