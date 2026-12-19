import { describe, expect, it, vi } from "vitest";
const { insert, audit } = vi.hoisted(() => ({
  insert: vi.fn().mockResolvedValue({ error: null }),
  audit: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({ insert, select: () => Promise.resolve({ data: [], error: null }) }) } }));
vi.mock("./db", () => ({
  newId: () => "sig-test",
  toJson: (value: unknown) => value,
  recordAudit: audit,
}));
import { signals } from "./signals";
describe("product-linked literature candidate creation", () => {
  it("persists the selected product, detection date and provenance without confirming the candidate", async () => {
    const result = await signals.createLiteratureSignal({
      product: "Example product",
      productId: "product-1",
      reaction: "Reported concern",
      literature: {
        articleId: "article-1",
        publication: "Journal",
        headline: "Observation",
        publicationDate: "2023-01-01",
        author: "Author",
        keywords: [],
        contextSnippet: "Source excerpt",
        riskLevel: "UNASSESSED",
        sourceUrl: "https://example.org/source",
      },
    });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ productId: "product-1", status: "POTENTIAL" }),
      }),
    );
    expect(result.detectedAt).toBe(result.createdAt);
    expect(result.detectedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(result.literature?.sourceUrl).toBe("https://example.org/source");
    expect(result.rationale).toBeUndefined();
  });
});
