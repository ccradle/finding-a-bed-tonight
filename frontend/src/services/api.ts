// Dev: Vite proxies /api → localhost:8080 (vite.config.ts), so BASE_URL is empty
// Production (nginx): nginx proxies /api → backend, so BASE_URL is empty
// Production (CDN/separate domain): set VITE_API_URL=https://api.example.com at build time
const BASE_URL = import.meta.env.VITE_API_URL || '';

export interface ErrorResponse {
  status: number;
  error: string;
  message: string;
  details?: Record<string, string>;
  /**
   * Structured context payload from the backend GlobalExceptionHandler
   * (Java field name {@code context} on {@code ErrorResponse}). Carries
   * client-parseable fields like {@code errorCode} (for
   * StructuredErrorException-flavored 400s),
   * {@code remaining_dv_shelter_count} (dv-policy-tenant-flag disable-
   * rejection), and {@code detail} (free-text exception message). The
   * field name was {@code details} in this TS interface previously,
   * which silently swallowed the {@code context} payload because the
   * names didn't match. Aligned 2026-05-02 alongside dv-policy-tenant-flag.
   */
  context?: Record<string, unknown>;
}

export class ApiError extends Error {
  public status: number;
  public error: string;
  public details?: Record<string, string>;
  public context?: Record<string, unknown>;

  constructor(response: ErrorResponse) {
    super(response.message);
    this.name = 'ApiError';
    this.status = response.status;
    this.error = response.error;
    this.details = response.details;
    this.context = response.context;
  }
}

function getAccessToken(): string | null {
  return localStorage.getItem('fabt_access_token');
}

function getRefreshToken(): string | null {
  return localStorage.getItem('fabt_refresh_token');
}

function clearTokens(): void {
  localStorage.removeItem('fabt_access_token');
  localStorage.removeItem('fabt_refresh_token');
}

/**
 * Single-flight token refresh (#224). A page load fans out several API calls; when
 * the access token has expired they all get 401 within milliseconds. Before this,
 * each one POSTed /auth/refresh on its own — under refresh-token rotation (v0.60.0)
 * the second POST replays an already-consumed token, which is exactly the reuse
 * signal that revokes the family. Now the first caller performs the refresh and the
 * others await the same promise.
 */
let refreshInFlight: Promise<boolean> | null = null;

function attemptTokenRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = doTokenRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function doTokenRefresh(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;

  try {
    const response = await fetch(`${BASE_URL}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok) return false;

    const data = await response.json();
    localStorage.setItem('fabt_access_token', data.accessToken);
    if (data.refreshToken) {
      localStorage.setItem('fabt_refresh_token', data.refreshToken);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Server-side logout (auth-brute-force-and-refresh-rotation D7): revokes the
 * refresh-token family so a token copied out of this browser cannot be used
 * later. Fire-and-forget: `keepalive` lets the request outlive the page, the
 * 1 s timeout keeps a slow network from delaying the local sign-out, and every
 * failure is swallowed because the server answers 204 regardless and the
 * caller clears local storage either way. Exported standalone (no storage
 * access) so it is unit-testable in the default Vitest environment.
 */
export async function revokeRefreshTokenOnServer(
  refreshToken: string | null,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 1000,
): Promise<void> {
  if (!refreshToken) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetchImpl(`${BASE_URL}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      keepalive: true,
      signal: controller.signal,
    });
  } catch {
    // Best effort: the server returns 204 even for unknown tokens; local sign-out proceeds.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Parallel 401 handlers all reach the "session is gone" branch; only the first
 * navigation should fire (the second aborted the first in Playwright traces and
 * double-counted against the edge limiter).
 */
let loginRedirectIssued = false;
function redirectToLoginOnce(): void {
  if (loginRedirectIssued) return;
  loginRedirectIssued = true;
  window.location.href = '/login';
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: { headers?: Record<string, string>; isFormData?: boolean; cache?: RequestCache }
): Promise<T> {
  const url = path.startsWith('http') ? path : `${BASE_URL}${path}`;

  const headers: Record<string, string> = { ...options?.headers };
  const token = getAccessToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (!options?.isFormData) {
    headers['Content-Type'] = 'application/json';
  }

  const fetchOptions: RequestInit = {
    method,
    headers,
  };
  if (options?.cache) {
    fetchOptions.cache = options.cache;
  }

  if (body !== undefined) {
    if (options?.isFormData) {
      fetchOptions.body = body as FormData;
    } else {
      fetchOptions.body = JSON.stringify(body);
    }
  }

  let response = await fetch(url, fetchOptions);

  if (response.status === 401) {
    const refreshed = await attemptTokenRefresh();
    if (refreshed) {
      const newToken = getAccessToken();
      if (newToken) {
        headers['Authorization'] = `Bearer ${newToken}`;
      }
      response = await fetch(url, { ...fetchOptions, headers });
    } else {
      clearTokens();
      redirectToLoginOnce();
      throw new ApiError({
        status: 401,
        error: 'Unauthorized',
        message: 'Session expired. Please log in again.',
      });
    }
  }

  if (!response.ok) {
    let errorBody: ErrorResponse;
    try {
      errorBody = await response.json();
    } catch {
      errorBody = {
        status: response.status,
        error: response.statusText,
        message: `Request failed with status ${response.status}`,
      };
    }
    // 429 from host nginx / Bucket4j: surface the Retry-After hint so callers can
    // show a countdown instead of a dead "try again" (RateLimitedNotice, chat 6.13).
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('Retry-After'));
      if (Number.isFinite(retryAfter) && retryAfter > 0) {
        errorBody.context = { ...(errorBody.context ?? {}), retryAfterSeconds: retryAfter };
      }
    }
    // Demo guard returns demo_restricted — rewrite message for friendly UX
    if (errorBody.error === 'demo_restricted') {
      errorBody.message = `${errorBody.message} This feature is available in a full deployment.`;
    }
    throw new ApiError(errorBody);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  // Handle empty 2xx bodies (e.g. backend endpoints that return
  // ResponseEntity.ok().build() — claim/release/reassign/accept/deny).
  // response.json() throws "Unexpected end of JSON input" on an empty
  // string, silently breaking any caller that awaits a callback after
  // the POST resolves. Read as text first and return undefined when
  // there is no body to parse.
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  get<T>(path: string, headers?: Record<string, string>, cache?: RequestCache): Promise<T> {
    return request<T>('GET', path, undefined, { headers, cache });
  },

  post<T>(path: string, body?: unknown, options?: { headers?: Record<string, string>; isFormData?: boolean }): Promise<T> {
    return request<T>('POST', path, body, options);
  },

  put<T>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return request<T>('PUT', path, body, { headers });
  },

  patch<T>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return request<T>('PATCH', path, body, { headers });
  },

  delete<T>(path: string, headers?: Record<string, string>): Promise<T> {
    return request<T>('DELETE', path, undefined, { headers });
  },
};
