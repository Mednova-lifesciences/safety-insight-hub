import { describe, expect, it } from "vitest";
import { normalizeLiteratureSourceUrl } from "./screener";

describe("normalizeLiteratureSourceUrl", () => {
  it("normalizes a valid HTTPS article link", () => {
    expect(normalizeLiteratureSourceUrl(" https://journal.example/article/123 ")).toBe(
      "https://journal.example/article/123",
    );
  });

  it("omits blank links and rejects invalid or non-HTTPS URLs", () => {
    expect(normalizeLiteratureSourceUrl("  ")).toBeUndefined();
    expect(normalizeLiteratureSourceUrl("javascript:alert(1)")).toBeUndefined();
    expect(
      normalizeLiteratureSourceUrl("https://user:secret@journal.example/article"),
    ).toBeUndefined();
    expect(normalizeLiteratureSourceUrl("not a URL")).toBeUndefined();
  });
});
