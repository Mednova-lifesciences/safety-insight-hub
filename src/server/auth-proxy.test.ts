import { afterEach, describe, expect, it, vi } from "vitest";
import { proxySignIn } from "./auth-proxy";
const endpoint = "https://app.example/api/auth/signin";
const request = () =>
  new Request(endpoint, {
    method: "POST",
    headers: {
      Origin: "https://app.example",
      Cookie: "unrelated=secret",
      Authorization: "Bearer stale",
    },
    body: JSON.stringify({ email: "synthetic@example.test", password: "test-only" }),
  });
afterEach(() => vi.unstubAllGlobals());
describe("sign-in relay", () => {
  it("forwards credentials only to the configured service and never caches tokens", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ access_token: "synthetic-token" }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetcher);
    const response = await proxySignIn(request(), "https://api.example/");
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.example/api/auth/signin",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "synthetic@example.test", password: "test-only" }),
        redirect: "error",
        cache: "no-store",
      }),
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ access_token: "synthetic-token" });
  });
  it("preserves backend credential rejection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response('{"detail":"Invalid credentials"}', { status: 401 })),
    );
    const response = await proxySignIn(request(), "https://api.example");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ detail: "Invalid credentials" });
  });
  it("rejects foreign origins and unsupported methods without contacting the service", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(
      (
        await proxySignIn(
          new Request(endpoint, { method: "POST", headers: { Origin: "https://foreign.example" } }),
          "https://api.example",
        )
      ).status,
    ).toBe(403);
    expect((await proxySignIn(new Request(endpoint), "https://api.example")).status).toBe(405);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("handles unavailable services without exposing credentials or internal errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private upstream detail")));
    expect((await proxySignIn(request(), undefined)).status).toBe(503);
    const response = await proxySignIn(request(), "https://api.example");
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("private upstream detail");
  });
});
