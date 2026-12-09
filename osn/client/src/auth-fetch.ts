import { errorCode, safeJson } from "./response-body";
import type { AuthFetch } from "./runtime";

export interface AuthFetchOptions {
  signal?: AbortSignal;
}

/** How every client error is built: the message, the HTTP status (0: no response), the server's code. */
export type ClientErrorCtor<E extends Error = Error> = new (
  message: string,
  status: number,
  code?: string,
) => E;

/**
 * `fetch`, `sessionFetch` for the routes that set the session cookie, or the
 * page's `authFetch` for the routes that need the access token.
 */
export type Transport = (url: string, init: RequestInit) => Promise<Response>;

const SESSION_REJECTIONS: ReadonlySet<unknown> = new Set([
  "AuthExpiredError",
  "TokenRefreshError",
  "ActiveProfileResetError",
  "StorageError",
]);

function isSessionRejection(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    SESSION_REJECTIONS.has((cause as { _tag?: unknown })._tag)
  );
}

/** Cap server-supplied error strings before surfacing to the UI. */
export function safeErrorMessage(value: unknown, status: number): string {
  if (typeof value !== "string" || value.length === 0) return `Request failed: ${status}`;
  return value.length > 200 ? `${value.slice(0, 200)}…` : value;
}

/**
 * The error for a response the caller cannot use. A refusal carries its
 * status, the server's message capped by {@link safeErrorMessage}, and the
 * server's code; a success whose body is not what the route sends carries its
 * status and no code.
 */
export function responseError<E extends Error>(
  ErrorCtor: ClientErrorCtor<E>,
  res: Response,
  body: unknown,
): E {
  if (res.ok) return new ErrorCtor(`Invalid response: ${res.status}`, res.status);
  const error =
    typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return new ErrorCtor(safeErrorMessage(error, res.status), res.status, errorCode(body));
}

/**
 * Send a request. A rejection — offline, DNS, CORS — becomes `ErrorCtor` at
 * status `0`, with two exceptions that pass through as they are: the caller
 * stopped the request itself (`init.signal` is aborted), or `authFetch` says
 * the session ended, could not be renewed, or moved to the default profile —
 * the provider and `isAuthExpiredError` read those, and none of them means
 * the server could not be reached.
 */
export async function reach(
  ErrorCtor: ClientErrorCtor,
  url: string,
  init?: RequestInit,
  transport?: Transport,
): Promise<Response> {
  try {
    return await (transport ? transport(url, init ?? {}) : fetch(url, init));
  } catch (cause) {
    if (init?.signal?.aborted || isSessionRejection(cause)) throw cause;
    throw new ErrorCtor("Could not reach the server", 0);
  }
}

/**
 * Run `request` under a deadline of `ms` milliseconds. `request` gets a signal
 * to pass to its `fetch`, which aborts at the deadline or when `callerSignal`
 * does. It should read the body before it settles, so a server that sends
 * headers and then stalls is bounded too.
 *
 * Past the deadline the call rejects with `ErrorCtor` at status `0`, as a
 * request that reached no server does, and then aborts the signal. The call
 * does not wait for `request` to see the abort: a wait that ignores the signal
 * (a token renewal inside `authFetch`) is bounded all the same, and whatever
 * `request` settles with afterwards is dropped. The caller's own abort rejects
 * the call with the signal's `reason`, untouched; a signal already aborted
 * sends nothing. Once the call settles, its timer and listener are gone.
 */
export function withDeadline<T>(
  ErrorCtor: ClientErrorCtor,
  ms: number,
  request: (signal: AbortSignal) => Promise<T>,
  callerSignal?: AbortSignal,
): Promise<T> {
  if (callerSignal?.aborted) return Promise.reject(callerSignal.reason);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onCallerAbort: (() => void) | undefined;
  const cutOff = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ErrorCtor("The server did not answer in time", 0));
      controller.abort();
    }, ms);
    if (callerSignal) {
      onCallerAbort = () => {
        reject(callerSignal.reason);
        controller.abort(callerSignal.reason);
      };
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  });
  const sent = new Promise<T>((resolve) => resolve(request(controller.signal)));
  return Promise.race([sent, cutOff]).finally(() => {
    clearTimeout(timer);
    if (onCallerAbort) callerSignal?.removeEventListener("abort", onCallerAbort);
  });
}

/**
 * Read a JSON body the caller needs. Throws `ErrorCtor` (see
 * {@link responseError}) when the response is a refusal or its body is not
 * JSON, so a success never resolves to `null`.
 */
export async function readJson<T>(
  ErrorCtor: ClientErrorCtor,
  res: Response,
): Promise<T & { error?: string }> {
  const body = await safeJson<T>(res);
  if (!res.ok || body === null) throw responseError(ErrorCtor, res, body);
  return body;
}

/** Shared `?limit=&offset=` pagination query builder for the package's list endpoints. */
export function qs(options?: { limit?: number; offset?: number }): string {
  if (!options) return "";
  const params = new URLSearchParams();
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.offset !== undefined) params.set("offset", String(options.offset));
  const str = params.toString();
  return str ? `?${str}` : "";
}

export interface AuthFetchers {
  authGet<T>(url: string, options?: AuthFetchOptions): Promise<T>;
  authPost<T>(url: string, body?: unknown, options?: AuthFetchOptions): Promise<T>;
  authPatch<T>(url: string, body: unknown, options?: AuthFetchOptions): Promise<T>;
  /** For endpoints that return a JSON body on success (e.g. `{ ok: true }`). */
  authDelete<T>(url: string, options?: AuthFetchOptions): Promise<T>;
  /** For callers that want no body back. Parses JSON only on the error path, so a
   * success response that is empty or unparseable still resolves. */
  authDeleteVoid(url: string, options?: AuthFetchOptions): Promise<void>;
}

/**
 * Build the five `auth*` helpers on `authFetch`, parameterised on the error
 * class each caller throws, which is built with the message, the response's
 * HTTP status and the server's code.
 */
export function createAuthFetchers(ErrorCtor: ClientErrorCtor, authFetch: AuthFetch): AuthFetchers {
  const send = (url: string, init: RequestInit) => reach(ErrorCtor, url, init, authFetch);

  async function request<T>(
    url: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    body: unknown,
    options: AuthFetchOptions | undefined,
  ): Promise<T> {
    const sendsJson = method === "POST" || method === "PATCH";
    const res = await send(url, {
      method,
      credentials: "same-origin",
      headers: sendsJson ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: options?.signal,
    });
    return readJson<T>(ErrorCtor, res);
  }

  async function authDeleteVoid(url: string, options?: AuthFetchOptions): Promise<void> {
    const res = await send(url, {
      method: "DELETE",
      credentials: "same-origin",
      signal: options?.signal,
    });
    if (!res.ok) throw responseError(ErrorCtor, res, await safeJson(res));
  }

  return {
    authGet: (url, options) => request(url, "GET", undefined, options),
    authPost: (url, body, options) => request(url, "POST", body, options),
    authPatch: (url, body, options) => request(url, "PATCH", body, options),
    authDelete: (url, options) => request(url, "DELETE", undefined, options),
    authDeleteVoid,
  };
}
