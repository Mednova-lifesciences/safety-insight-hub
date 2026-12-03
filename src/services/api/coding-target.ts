export function canAcceptCoding(s: { matchType: string; code: string; dictionaryVersion: string }) {
  return (
    s.matchType !== "AI_SUGGESTED" &&
    !!s.code.trim() &&
    s.code !== "AI-SUGGESTED" &&
    !!s.dictionaryVersion.trim() &&
    !/^(AI-SUGGESTED|DEMO-)/i.test(s.dictionaryVersion)
  );
}
