import { describe, expect, it } from "vitest";
import { displayFieldValue, parseEditedValue } from "./document-field-values";

const list = { valueType: "array" };
const ingredients = ["DIPHENHYDRAMINE HYDROCHLORIDE", "AMMONIUM CHLORIDE"];
describe("human-readable document decisions", () => {
  it("round-trips ingredient lines without showing storage syntax", () => {
    expect(displayFieldValue(ingredients)).toBe(ingredients.join("\n"));
    expect(parseEditedValue(displayFieldValue(ingredients), list)).toEqual(ingredients);
  });
  it("accepts edited plain lines and ignores empty lines", () => {
    expect(parseEditedValue("  first\r\n\r\n second \n", list)).toEqual(["first", "second"]);
  });
  it("preserves meaningful commas and quotes within an item", () => {
    expect(parseEditedValue('1,2-propanediol\nChildren\'s "sugar free" syrup', list)).toEqual([
      "1,2-propanediol",
      'Children\'s "sugar free" syrup',
    ]);
  });
  it("accepts the old JSON format and lists with outer brackets removed", () => {
    expect(parseEditedValue(JSON.stringify(ingredients), list)).toEqual(ingredients);
    expect(parseEditedValue('"DIPHENHYDRAMINE HYDROCHLORIDE",\n"AMMONIUM CHLORIDE"', list)).toEqual(
      ingredients,
    );
  });
  it("rejects malformed or non-text JSON instead of saving corrupted list items", () => {
    expect(() => parseEditedValue('["first"', list)).toThrow("one item per line");
    expect(() => parseEditedValue('[1, "second"]', list)).toThrow("must be text");
  });
  it("uses typed booleans and whole numbers", () => {
    expect(parseEditedValue("false", { valueType: "boolean" })).toBe(false);
    expect(parseEditedValue("60", { valueType: "integer" })).toBe(60);
    expect(() => parseEditedValue("1.5", { valueType: "integer" })).toThrow("whole number");
    expect(() => parseEditedValue(" ", { valueType: "integer" })).toThrow("whole number");
  });
});
