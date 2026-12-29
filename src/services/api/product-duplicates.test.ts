import { describe, expect, it } from "vitest";
import { findDuplicateDrug } from "./products";

const amoxil = { id: "1", name: "Amoxil", strength: "250 mg", dosageForm: "Capsule" };
describe("duplicate drugs", () => {
  it("matches the same drug whatever the case or spacing", () => {
    expect(findDuplicateDrug([amoxil], { name: " AMOXIL ", strength: "250mg" })?.id).toBe("1");
    expect(findDuplicateDrug([amoxil], { name: "amoxil" })?.id).toBe("1");
  });
  it("allows another strength, form or name", () => {
    expect(findDuplicateDrug([amoxil], { name: "Amoxil", strength: "500 mg" })).toBeUndefined();
    expect(findDuplicateDrug([amoxil], { name: "Amoxil", dosageForm: "Syrup" })).toBeUndefined();
    expect(findDuplicateDrug([amoxil], { name: "Amoxil Forte" })).toBeUndefined();
  });
  it("does not match a drug with itself", () => {
    expect(findDuplicateDrug([amoxil], amoxil, "1")).toBeUndefined();
  });
});
