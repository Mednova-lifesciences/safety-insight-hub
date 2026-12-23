/** JSONB may reorder object keys on every round trip. Compare semantic JSON
 * content, not insertion order, or a no-op refresh invalidates reviewed
 * sections and evidence-linked assessment proposals. Array order remains
 * meaningful; undefined properties are omitted like JSON.stringify. */
export function stableEvidence(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b)));
  });
}
