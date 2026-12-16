import "./lib/error-capture";
import { proxySignIn } from "./server/auth-proxy";
import { proxyStaffApi } from "./server/staff-api-proxy";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

function documentPolicy(response: Response): Response {
  if (!response.headers.get("content-type")?.includes("text/html")) return response;
  const allowed = new Set(["'self'"]);
  const db =
    import.meta.env["VITE_SUPABASE_URL"] ||
    import.meta.env["SUPABASE_URL"] ||
    process.env["SUPABASE_URL"];
  const api = import.meta.env["VITE_PV_API_BASE_URL"];
  for (const endpoint of [db, api]) {
    if (!endpoint) continue;
    const url = new URL(endpoint);
    if (!["https:", "http:"].includes(url.protocol)) continue;
    allowed.add(url.origin);
    if (endpoint === db) allowed.add(url.origin.replace(/^http/, "ws"));
  }
  const headers = new Headers(response.headers);
  headers.set(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src ${[...allowed].join(" ")}; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    if (new URL(request.url).pathname === "/api/auth/signin") {
      return proxySignIn(request, import.meta.env["VITE_PV_API_BASE_URL"]);
    }
    if (
      /^\/api\/(?:coding|ai|intake)(?:\/|$)/.test(new URL(request.url).pathname) ||
      new URL(request.url).pathname === "/api/auth/me"
    ) {
      return proxyStaffApi(request, import.meta.env["VITE_PV_API_BASE_URL"]);
    }
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return documentPolicy(await normalizeCatastrophicSsrResponse(response));
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
