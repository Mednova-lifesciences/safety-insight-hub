/** Narrow server-side relay: passwords still go to the existing auth service. */
export async function proxySignIn(
  request: Request,
  apiBase: string | undefined,
): Promise<Response> {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ detail: "Method not allowed" }), {
      status: 405,
      headers: { ...headers, Allow: "POST" },
    });
  }
  if (!apiBase)
    return new Response(JSON.stringify({ detail: "Authentication service unavailable" }), {
      status: 503,
      headers,
    });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return new Response(JSON.stringify({ detail: "Origin not allowed" }), { status: 403, headers });
  }
  try {
    const upstream = await fetch(`${apiBase.replace(/\/$/, "")}/api/auth/signin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: await request.text(),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
      redirect: "error",
      cache: "no-store",
    });
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    // Never log the body, credentials, tokens, or upstream response here.
    return new Response(
      JSON.stringify({ detail: "Authentication service unavailable. Please try again." }),
      { status: 502, headers },
    );
  }
}
