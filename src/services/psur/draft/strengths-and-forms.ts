import rules from "@/shared/strength-form-rules.json";

/** A dosage form or pack volume alone must not pass the draft's completeness check. */
export function hasCompleteStrengthsAndForms(value: unknown): boolean {
  if (typeof value !== "string" || !new RegExp(rules.formPattern, "i").test(value)) return false;
  const active = [...value.matchAll(new RegExp(rules.quantityPattern, "gi"))].filter(
    (match) => !rules.volumeUnits.includes(match[2]!.toLowerCase()),
  );
  if (!active.length) return false;
  return (
    !new RegExp(rules.liquidPattern, "i").test(value) ||
    active.some((match) => match[2] === "%") ||
    new RegExp(rules.basisPattern, "i").test(value)
  );
}
