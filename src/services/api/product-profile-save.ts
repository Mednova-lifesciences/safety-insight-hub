import type { CatalogDrug, CatalogDrugInput } from "./products";
import type { ProductSearchProfile } from "./product-search-profile";

/** Preserve separately approved search facts when the catalogue form has not changed. */
export function profileForCatalogSave(
  profile: ProductSearchProfile,
  productId: string,
  input: CatalogDrugInput,
  previous?: CatalogDrug,
): ProductSearchProfile {
  const changed = (key: "name" | "activeIngredient" | "strength" | "route" | "holder") =>
    !previous || input[key] !== previous[key];
  return {
    ...profile,
    productId,
    registeredName: changed("name") ? input.name : profile.registeredName || input.name,
    activeIngredients: changed("activeIngredient")
      ? (input.activeIngredient
          ?.split(/[;,]/)
          .map((value) => value.trim())
          .filter(Boolean) ?? [])
      : profile.activeIngredients,
    strength: changed("strength") ? (input.strength ?? "") : profile.strength,
    route: changed("route") ? (input.route ?? "") : profile.route,
    marketingAuthorizationHolder: changed("holder")
      ? (input.holder ?? "")
      : profile.marketingAuthorizationHolder,
    manufacturer: profile.manufacturer || input.manufacturer || input.holder || "",
  };
}
