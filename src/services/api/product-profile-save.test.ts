import { describe, expect, it } from "vitest";
import { emptyProductSearchProfile } from "./product-search-profile";
import { profileForCatalogSave } from "./product-profile-save";
const previous = {
  id: "p",
  name: "Catalogue name",
  activeIngredient: "Catalogue ingredient",
  strength: "Old strength",
  route: "Oral",
  holder: "Catalogue holder",
};
const profile = {
  ...emptyProductSearchProfile("p"),
  registeredName: "Approved registered name",
  activeIngredients: ["Approved ingredient"],
  strength: "Approved strength",
  route: "Approved route",
  marketingAuthorizationHolder: "Approved holder",
  formulation: "Approved formulation",
};
describe("catalogue saves preserve approved search profile values", () => {
  it("keeps approved profile fields on an unchanged Edit save", () => {
    const next = profileForCatalogSave(profile, "p", previous, previous);
    expect(next.registeredName).toBe(profile.registeredName);
    expect(next.activeIngredients).toEqual(profile.activeIngredients);
    expect(next.strength).toBe(profile.strength);
    expect(next.formulation).toBe(profile.formulation);
    expect(next.marketingAuthorizationHolder).toBe(profile.marketingAuthorizationHolder);
  });
  it("updates linked fields only after an explicit catalogue edit", () => {
    const next = profileForCatalogSave(
      profile,
      "p",
      { ...previous, name: "Edited name", activeIngredient: "One; Two" },
      previous,
    );
    expect(next.registeredName).toBe("Edited name");
    expect(next.activeIngredients).toEqual(["One", "Two"]);
    expect(next.strength).toBe(profile.strength);
  });
});
