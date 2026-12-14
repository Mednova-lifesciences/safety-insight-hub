/**
 * HTTP client for the MedNova PV Assist FastAPI layer.
 *
 * The FastAPI service wraps the existing Python `pv_assist` package
 * (audit, llm, seriousness, coding, linelist, psur). Nothing in this
 * repository re-implements those algorithms.
 *
 * Configure the backend by setting VITE_PV_API_BASE_URL (e.g.
 * http://localhost:8000) before running the app locally. Until that is set,
 * every call rejects with `ApiNotConfiguredError` and the UI renders an
 * explicit "pending integration" state instead of inventing results.
 *
 * Authentication: the bearer token comes from the Supabase JS client's own
 * session (see getAuthToken below), not a static copy — Supabase auto-
 * refreshes that session in the background (autoRefreshToken: true), so a
 * call made after the ~1 hour access-token lifetime still gets a valid
 * token instead of a stale one that 401s. No API keys or model credentials
 * ever live in this client.
 */

import { supabase } from "@/integrations/supabase/client";

export const API_BASE_URL: string =
  (import.meta.env["VITE_PV_API_BASE_URL"] as string | undefined)?.replace(/\/$/, "") ?? "";

export const isApiConfigured = () => API_BASE_URL.length > 0;

// Token management
export const getStoredToken = (): string | null => {
  try {
    return localStorage.getItem("auth_token");
  } catch {
    return null;
  }
};

export const setStoredToken = (token: string | null): void => {
  try {
    if (token) {
      localStorage.setItem("auth_token", token);
    } else {
      localStorage.removeItem("auth_token");
    }
  } catch {
    // Silent fail for localStorage access issues
  }
};

/**
 * The token actually sent on every FastAPI request. Prefers the Supabase
 * client's current session token — Supabase transparently refreshes this
 * in the background, so it's still valid long after sign-in — falling
 * back to the static localStorage copy only if no Supabase session exists
 * (e.g. a call made before syncSupabaseSession() has run). Never throws:
 * an errored/missing session just means no token is attached, same as
 * before this existed.
 */
async function getAuthToken(): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (!error && data.session?.access_token) return data.session.access_token;
  } catch {
    /* fall through to the static copy below */
  }
  return getStoredToken();
}

export class ApiNotConfiguredError extends Error {
  readonly kind = "not_configured";
  constructor(public endpoint: string) {
    super(
      `The PV Assist backend is not connected. Set VITE_PV_API_BASE_URL and expose ${endpoint} from the FastAPI layer.`,
    );
    this.name = "ApiNotConfiguredError";
  }
}

export class ApiError extends Error {
  readonly kind = "http_error";
  constructor(
    public status: number,
    message: string,
    public detail?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * "This backend simply isn't connected" — the condition that makes the
 * seeded demo dataset the right thing to show, as opposed to a genuine
 * failure of a connected backend, which must surface as an error.
 *
 * Services that read Supabase directly (PSUR, line-list, cases…) never
 * construct an ApiNotConfiguredError: an unconfigured Supabase client
 * throws a plain Error from integrations/supabase/client.ts. Matching only
 * the typed error therefore left every Supabase-backed screen rendering
 * "Backend request failed — Missing Supabase environment variable(s)"
 * while the header still advertised "Demo dataset", with the demo data
 * unreachable. Recognising that message here is what makes demo mode
 * actually work for those screens.
 */
const SUPABASE_NOT_CONFIGURED = /Missing Supabase environment variable/i;

/**
 * Postgres' answer when a query arrives without a usable session.
 *
 * The `authenticated` role holds full grants on the application tables;
 * `anon` holds none. So a request made with no live Supabase session is
 * refused at the GRANT level and surfaces as, verbatim,
 * "permission denied for table pv_psur_documents". A real user hit exactly
 * that: the app had restored a session from localStorage and showed him a
 * signed-in dashboard, while every read went out as anon.
 *
 * This is never a permissions *configuration* problem to report to the
 * user — it means the session lapsed. See isSessionLapsed.
 */
const PERMISSION_DENIED = /permission denied for (table|schema|relation)/i;

/** True when a failure means "your session is no longer valid", as opposed
 *  to a genuine backend fault. Callers should prompt a fresh sign-in rather
 *  than showing the raw database error. */
export const isSessionLapsed = (e: unknown): boolean =>
  e instanceof Error && PERMISSION_DENIED.test(e.message);

/** What to show a person when their session has lapsed. Deliberately does
 *  not mention tables, roles or grants — none of that is actionable, and
 *  all of it reads as a broken product. */
export const SESSION_LAPSED_MESSAGE = "Your session has expired. Please sign in again to continue.";

/** True when the backend could not verify the session because the hop to
 *  Supabase failed, not because anything is wrong with the caller. The
 *  backend answers 503 for this (see dependencies.py) precisely so it is
 *  not mistaken for a lapsed session: telling someone with a perfectly
 *  valid session to sign in again is worse than telling them to retry. */
export const isVerificationUnavailable = (e: unknown): boolean =>
  e instanceof ApiError && e.status === 503;

export const VERIFICATION_UNAVAILABLE_MESSAGE =
  "Could not reach the sign-in service just now. Nothing was lost — please try again.";

export const isNotConfigured = (e: unknown): e is ApiNotConfiguredError =>
  e instanceof ApiNotConfiguredError ||
  (e instanceof Error && SUPABASE_NOT_CONFIGURED.test(e.message));

interface RequestOptions {
  /** Use the website server for endpoints with a dedicated proxy. */
  sameOrigin?: boolean;
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  query?: Record<string, string | number | boolean | undefined>;
  token?: string;
}

export async function apiRequest<T>(
  endpoint: string,
  { method = "GET", body, signal, query, token, sameOrigin = false }: RequestOptions = {},
): Promise<T> {
  if (!isApiConfigured()) throw new ApiNotConfiguredError(endpoint);

  // JSON staff operations use the website's fixed-upstream relay, including
  // protected previews. Keep document uploads on the established direct path
  // so the website host's request-size limit does not reduce upload capacity.
  const relay =
    sameOrigin ||
    (!(body instanceof FormData) &&
      (/^\/api\/(?:coding|ai|intake)(?:\/|$)/.test(endpoint) || endpoint === "/api/auth/me"));
  const base = relay && typeof window !== "undefined" ? window.location.origin : API_BASE_URL;
  const url = new URL(`${base}${endpoint}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
  }

  // Use the explicitly provided token (rare — a caller doing its own
  // token handling) or the current, Supabase-refreshed session token.
  const authToken = token || (await getAuthToken());
  const headers: Record<string, string> = {};

  if (!body || !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  if (authToken) {
    headers["Authorization"] = `Bearer ${authToken}`;
  }

  const isForm = body instanceof FormData;
  const res = await fetch(url.toString(), {
    method,
    credentials: "include",
    signal: signal ?? null,
    headers,
    body: isForm ? (body as FormData) : body ? JSON.stringify(body) : null,
  });

  if (!res.ok) {
    let detail: unknown;
    try {
      detail = await res.json();
    } catch {
      detail = await res.text().catch(() => undefined);
    }
    throw new ApiError(res.status, `${method} ${endpoint} failed (${res.status})`, detail);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function apiUpload<T>(endpoint: string, file: File, fields?: Record<string, string>) {
  const form = new FormData();
  form.append("file", file);
  for (const [k, v] of Object.entries(fields ?? {})) form.append(k, v);
  return apiRequest<T>(endpoint, { method: "POST", body: form });
}
