import { describe, expect, it, vi } from "vitest";
import { fetchAllPages } from "./pagination";

describe("fetchAllPages", () => {
  it("continues through every page, including when the server returns smaller pages", async () => {
    const rows = Array.from({ length: 7 }, (_, id) => ({ id }));
    const fetchPage = vi.fn(async (from: number, to: number) => ({
      data: rows.slice(from, Math.min(from + 2, to + 1)),
      error: null,
    }));

    await expect(fetchAllPages(fetchPage, 5)).resolves.toEqual(rows);
    expect(fetchPage.mock.calls.map(([from]) => from)).toEqual([0, 2, 4, 6, 7]);
  });

  it("surfaces page errors instead of returning a partial result", async () => {
    await expect(
      fetchAllPages(async () => ({ data: null, error: { message: "page failed" } })),
    ).rejects.toThrow("page failed");
  });
});
