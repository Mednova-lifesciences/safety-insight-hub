/** Human-readable review values; storage still receives the destination's typed value. */
export function displayFieldValue(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(String).join("\n");
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

export function parseEditedValue(text: string, target: { valueType: string }): unknown {
  if (target.valueType === "array") {
    const trimmed = text.trim();
    // Accept lists pasted from the previous editor, but never save malformed JSON as an item.
    if (trimmed.startsWith("[")) {
      let value: unknown;
      try {
        value = JSON.parse(trimmed);
      } catch {
        throw new Error("Enter one item per line, without brackets or surrounding quotes.");
      }
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
        throw new Error("Each list item must be text.");
      }
      return value.map((item: string) => item.trim()).filter(Boolean);
    }
    return trimmed
      .split(/\r?\n/)
      .map((line) => {
        // Tolerate a pasted list with its outer brackets removed.
        const item = line.trim();
        const quoted = item.match(/^"(.*)"\s*,?$/) ?? item.match(/^'(.*)'\s*,?$/);
        return quoted ? quoted[1]!.trim() : item;
      })
      .filter(Boolean);
  }
  if (target.valueType === "boolean") {
    if (text.trim() === "true") return true;
    if (text.trim() === "false") return false;
    throw new Error("Choose Yes or No.");
  }
  if (target.valueType === "integer") {
    const value = Number(text);
    if (!text.trim() || !Number.isSafeInteger(value)) throw new Error("Enter a whole number.");
    return value;
  }
  return text.trim();
}
