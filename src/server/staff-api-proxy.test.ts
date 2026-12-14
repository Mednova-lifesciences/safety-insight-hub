import { afterEach, describe, expect, it, vi } from "vitest";
import { proxyStaffApi } from "./staff-api-proxy";
const request = (path = "/api/coding/meddra/search?q=Rash", options: RequestInit = {}) =>
  new Request(`https://app.example${path}`, {
    headers: {
      Authorization: "Bearer synthetic-user",
      Origin: "https://app.example",
      Cookie: "private=unrelated",
      "x-vercel-trusted-oidc-idp-token": "do-not-forward",
    },
    ...options,
  });
afterEach(() => vi.unstubAllGlobals());
describe("staff API relay", () => {
  it("preserves the fixed upstream, query, caller token and response status", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response('[{"term":"Rash"}]', {
          status: 200,
          headers: { "Content-Type": "application/json", "Set-Cookie": "must-not-forward" },
        }),
      );
    vi.stubGlobal("fetch", fetcher);
    const response = await proxyStaffApi(request(), "https://api.example");
    const [url, options] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example/api/coding/meddra/search?q=Rash");
    expect(options.headers.get("Authorization")).toBe("Bearer synthetic-user");
    for (const key of ["cookie", "x-vercel-trusted-oidc-idp-token"])
      expect(options.headers.has(key)).toBe(false);
    expect(options.redirect).toBe("error");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(await response.json()).toEqual([{ term: "Rash" }]);
  });
  it("rejects foreign origins, unauthenticated requests, unrelated routes and methods", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(
      (
        await proxyStaffApi(
          request("/api/coding/search", {
            headers: { Origin: "https://foreign.example", Authorization: "Bearer synthetic" },
          }),
          "https://api.example",
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await proxyStaffApi(
          request("/api/intake/conversations", { headers: {} }),
          "https://api.example",
        )
      ).status,
    ).toBe(401);
    expect((await proxyStaffApi(request("/private/admin"), "https://api.example")).status).toBe(
      404,
    );
    expect(
      (
        await proxyStaffApi(
          request("/api/coding/search", { method: "OPTIONS" }),
          "https://api.example",
        )
      ).status,
    ).toBe(405);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("forwards JSON bodies and preserves an upstream rejection", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response('{"detail":"Access denied"}', { status: 403 }));
    vi.stubGlobal("fetch", fetcher);
    const r = await proxyStaffApi(
      request("/api/ai/literature/analyze", { method: "POST", body: '{"title":"Synthetic"}' }),
      "https://api.example",
    );
    expect(new TextDecoder().decode(fetcher.mock.calls[0]![1].body)).toBe('{"title":"Synthetic"}');
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ detail: "Access denied" });
  });
  it("handles unavailable services without leaking private details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private credentials")));
    expect((await proxyStaffApi(request(), undefined)).status).toBe(503);
    const r = await proxyStaffApi(request(), "https://api.example");
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain("private credentials");
  });
});
