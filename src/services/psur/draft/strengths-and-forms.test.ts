import { describe, expect, it } from "vitest";
import { hasCompleteStrengthsAndForms } from "./strengths-and-forms";
import { missingInputs } from "./status";
import { SECTION_BY_ID } from "./template";
import type { PsurDraft } from "./drafts";

describe("strength and dosage form completeness", () => {
  it.each(["SYRUP", "Tablet", "Syrup 100 mL", "Syrup; ammonium chloride 135 mg"])(
    "flags an incomplete value: %s",
    (value) => {
      expect(hasCompleteStrengthsAndForms(value)).toBe(false);
    },
  );
  it.each([
    "Syrup; diphenhydramine hydrochloride 14 mg and ammonium chloride 135 mg per 5 mL",
    "Paracetamol 500 mg tablets",
    "Hydrocortisone .5% solution",
    "Example 100,000 IU capsules",
  ])("recognises a complete value: %s", (value) => {
    expect(hasCompleteStrengthsAndForms(value)).toBe(true);
  });
  it("keeps the title-page field incomplete even when a form-only string was approved previously", () => {
    const draft = { inputs: { strengthsAndForms: "SYRUP" } } as PsurDraft;
    expect(missingInputs(draft, SECTION_BY_ID.TITLE_PAGE)).toContain("strengthsAndForms");
    draft.inputs.strengthsAndForms = "Example 250 mg capsules";
    expect(missingInputs(draft, SECTION_BY_ID.TITLE_PAGE)).not.toContain("strengthsAndForms");
  });
});
