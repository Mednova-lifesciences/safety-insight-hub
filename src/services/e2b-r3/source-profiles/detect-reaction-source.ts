/** Conservative file-level detection. An unresolved code must never become reaction text. */
export function detectReactionSource(
  rows: readonly { reaction?: string; reaction_code?: string }[],
  reactionCodes: readonly string[] = [],
): "generic-coded" | "generic-verbatim" {
  const known = new Set(reactionCodes.map((code) => code.trim().toUpperCase()));
  for (const row of rows) {
    if (row.reaction_code?.trim()) return "generic-coded";
    for (const token of (row.reaction ?? "")
      .split(/[,;|/]/)
      .map((s) => s.trim())
      .filter(Boolean)) {
      if (
        known.has(token.toUpperCase()) ||
        /^(?:\d+(?:\.\d+)?|[A-Za-z]{1,5}[-_]?\d+[A-Za-z]?)$/.test(token)
      )
        return "generic-coded";
    }
  }
  return "generic-verbatim";
}
