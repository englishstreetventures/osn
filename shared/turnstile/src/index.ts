/** Cloudflare's managed siteverify endpoint. */
export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Minimal fetch shape this module needs. The global `fetch` satisfies it; a
 * structural type (rather than `typeof fetch`) avoids coupling to lib-dom's
 * `preconnect` member, which a test's stand-in doesn't have.
 */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

const globalFetch: FetchLike = (input, init) => fetch(input, init);

/** Result of a single siteverify attempt. `ok` is the only field a gate needs. */
export interface TurnstileVerifyResult {
  /** True only when Cloudflare confirmed the token is valid + unredeemed. */
  ok: boolean;
  /**
   * Cloudflare's machine-readable error codes (e.g. `invalid-input-response`,
   * `timeout-or-duplicate`, `missing-input-response`), after `http-<status>` when
   * it answered outside 2xx, as it does a secret it does not know. Safe to log —
   * they carry no token, no secret, no PII. Empty on success.
   */
  errorCodes: readonly string[];
}

/** The error code of an answer that Cloudflare marks as made with one of the test secrets it publishes. */
export const TESTING_SECRET = "testing-secret";

/** How a verifier treats what Cloudflare answers. */
export interface TurnstileOptions {
  /**
   * Refuses, as {@link TESTING_SECRET}, an answer Cloudflare marks as made with
   * one of its published test secrets, which can pass any token. Off by default.
   */
  readonly refuseTestingSecret?: boolean;
}

export interface TurnstileVerifier {
  /**
   * Verify a client-supplied Turnstile token. Fail-closed: a missing/blank
   * token short-circuits to `{ ok: false }` without a network call; a network
   * or parse error also resolves to `{ ok: false }` (never throws).
   *
   * @param token    the `cf-turnstile-response` value from the widget
   * @param remoteip the caller's IP (`cf-connecting-ip`), optional. Passed to
   *                 siteverify when present for Cloudflare's own risk scoring.
   */
  verify(
    token: string | undefined | null,
    remoteip?: string | null,
  ): Promise<TurnstileVerifyResult>;
}

interface SiteverifyResponse {
  success?: boolean;
  "error-codes"?: unknown;
  metadata?: { result_with_testing_key?: unknown } | null;
}

const codesIn = (data: SiteverifyResponse): readonly string[] => {
  const codes = data["error-codes"];
  return Array.isArray(codes) ? codes.filter((code) => typeof code === "string") : [];
};

const codesOf = async (res: Response): Promise<readonly string[]> => {
  try {
    return codesIn((await res.json()) as SiteverifyResponse);
  } catch {
    return [];
  }
};

/**
 * Raw siteverify call. Exported for tests + advanced callers; most code should
 * use {@link createTurnstileVerifier} so the key-optional branch is handled.
 *
 * `fetchImpl` is injectable purely for unit tests — production always uses the
 * global fetch. Never throws: any failure maps to `{ ok: false }`.
 */
export async function siteverify(
  secret: string,
  token: string,
  remoteip: string | null | undefined,
  fetchImpl: FetchLike = globalFetch,
  { refuseTestingSecret = false }: TurnstileOptions = {},
): Promise<TurnstileVerifyResult> {
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token);
  if (remoteip) form.set("remoteip", remoteip);

  try {
    const res = await fetchImpl(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      return { ok: false, errorCodes: [`http-${res.status}`, ...(await codesOf(res))] };
    }
    const data = (await res.json()) as SiteverifyResponse;
    if (refuseTestingSecret && data.metadata?.result_with_testing_key === true) {
      return { ok: false, errorCodes: [...codesIn(data), TESTING_SECRET] };
    }
    return {
      ok: data.success === true,
      errorCodes: codesIn(data),
    };
  } catch {
    return { ok: false, errorCodes: ["siteverify-unreachable"] };
  }
}

/**
 * Build a verifier from an optional secret.
 *
 *  - `secret` unset / empty / whitespace ⇒ returns `null` (Turnstile not
 *    configured — caller skips the gate entirely).
 *  - `secret` present ⇒ returns a fail-closed {@link TurnstileVerifier}.
 *
 * @param secret   the widget's secret, from the Worker secret of the gate it is for, or undefined.
 * @param fetchImpl test seam; defaults to the global fetch.
 * @param options  how to treat an answer, off by default ({@link TurnstileOptions}).
 */
export function createTurnstileVerifier(
  secret: string | undefined | null,
  fetchImpl: FetchLike = globalFetch,
  options: TurnstileOptions = {},
): TurnstileVerifier | null {
  const trimmed = secret?.trim();
  if (!trimmed) return null;

  return {
    async verify(token, remoteip) {
      if (!token || token.trim() === "") {
        return { ok: false, errorCodes: ["missing-input-response"] };
      }
      return siteverify(trimmed, token, remoteip ?? null, fetchImpl, options);
    },
  };
}
