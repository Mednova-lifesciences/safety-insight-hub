/** Fixed-upstream relay for authenticated staff JSON operations. */
export async function proxyStaffApi(
  request: Request,
  apiBase: string | undefined,
): Promise<Response> {
  const responseHeaders = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  const fail = (status: number, detail: string) =>
    new Response(JSON.stringify({ detail }), { status, headers: responseHeaders });
  const incoming = new URL(request.url);
  if (
    !/^\/api\/(?:coding|ai|intake)(?:\/|$)/.test(incoming.pathname) &&
    incoming.pathname !== "/api/auth/me"
  )
    return fail(404, "Not found");
  if (!apiBase) return fail(503, "Service temporarily unavailable. Please try again.");
  if (!["GET", "POST", "PATCH", "PUT", "DELETE"].includes(request.method))
    return fail(405, "Method not allowed");
  const origin = request.headers.get("origin");
  if (origin && origin !== incoming.origin) return fail(403, "Origin not allowed");
  const bearer = request.headers.get("authorization");
  if (!bearer?.startsWith("Bearer ")) return fail(401, "Please sign in to continue.");
  // Forward only the caller's token and content type, never cookies, Vercel
  // protection credentials, service-role credentials or arbitrary request headers.
  const headers = new Headers({ Authorization: bearer });
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);
  try {
    const upstreamBase = new URL(apiBase);
    if (!["https:", "http:"].includes(upstreamBase.protocol))
      return fail(503, "Service temporarily unavailable.");
    const target = new URL(incoming.pathname + incoming.search, upstreamBase);
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      ...(request.method === "GET" ? {} : { body: await request.arrayBuffer() }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(120_000)]),
      redirect: "error",
      cache: "no-store",
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        ...responseHeaders,
        "Content-Type": upstream.headers.get("content-type") || "application/json",
      },
    });
  } catch {
    return fail(502, "Service temporarily unavailable. Please try again.");
  }
}
