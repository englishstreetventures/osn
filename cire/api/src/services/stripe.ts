import { toStripeAmount } from "@cire/places/gift-amount";
import { Data, Effect } from "effect";

const STRIPE_API_BASE = "https://api.stripe.com";

/**
 * The API version this code is written against, pinned per request. It sets
 * which parameters these calls may send and the shape of Stripe's answers to
 * them. It does not set the version of any webhook event: an event arrives in
 * its endpoint's version, or the account's default for an endpoint created
 * without one (wiki/cire/stripe-webhooks.md §API version).
 */
export const STRIPE_API_VERSION = "2026-08-26.dahlia";

/**
 * How far a webhook's timestamp may be from ours before it is refused, in
 * seconds. Stripe's own default, and the reason the check is not just an HMAC:
 * a valid signature is valid forever, so without a window a captured delivery
 * can be replayed at any point in the future.
 */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/** How long any one Stripe call may take before it is a failure. */
export const STRIPE_CALL_TIMEOUT = "10 seconds";

/** A Stripe call that did not do what it was asked. */
export class StripeError extends Data.TaggedError("StripeError")<{
  readonly reason: string;
  /** HTTP status, when there was a response at all. */
  readonly status?: number;
  /** Stripe's machine-readable `error.code`, never its message. */
  readonly code?: string;
}> {}

class StripeSignatureError extends Data.TaggedError("StripeSignatureError")<{
  readonly reason: "malformed" | "no-match" | "too-old" | "unconfigured";
}> {}

/** The subset of a connected account this product reads. */
export interface StripeAccount {
  id: string;
  /** Whether the account can take a payment TODAY — the only gate that matters. */
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  /** Onboarding is finished and Stripe wants nothing more right now. */
  detailsSubmitted: boolean;
  /**
   * The currency Stripe settles this account's charges in, upper-case ISO.
   *
   * Null when Stripe has not said — an account can exist before it has one.
   * Under direct charges the connected account is the merchant of record, so a
   * Checkout Session priced in anything else is either converted on Stripe's
   * terms or refused, which is why the settings route compares this against the
   * wedding's own currency before it lets cash gifts be turned on.
   */
  defaultCurrency: string | null;
  /**
   * Stripe's account `type` (`express`, `standard`, `custom`, `none`), where the
   * payload carried one. Only the OAuth connect reads it: an account connected
   * that way must be `standard`.
   */
  type?: string;
}

/** A one-time hosted onboarding URL. Short-lived by design — minutes, not days. */
export interface StripeAccountLink {
  url: string;
  /** Unix seconds. Past it, the link 404s and a fresh one must be minted. */
  expiresAt: number;
}

export interface CreateAccountInput {
  /** Two-letter country of the couple's bank account. */
  country: string;
  email?: string | null;
  /** Written to the account's metadata so a webhook can be traced back. */
  weddingId: string;
  /**
   * How many times the wedding's account has been cleared
   * (`registry_settings.stripe_account_generation`), as read before this call.
   * Part of the idempotency key, so a create after a clear is a new account.
   */
  generation: number;
}

export interface CreateAccountLinkInput {
  accountId: string;
  /** Where Stripe sends a guest whose link expired mid-flow. */
  refreshUrl: string;
  /** Where Stripe sends them when they finish — or abandon — onboarding. */
  returnUrl: string;
}

export interface CreateCheckoutSessionInput {
  /** The couple's connected account. The charge is DIRECT — see the header. */
  accountId: string;
  /** In the currency's smallest unit; the client turns it into Stripe's figure. */
  amountMinor: number;
  /** The wedding's primary currency, lower-cased for Stripe. */
  currency: string;
  /** What the guest sees on the Stripe page and on their statement line. */
  productName: string;
  successUrl: string;
  cancelUrl: string;
  /**
   * Carried through the payment and handed back by the webhook. Small and
   * bounded: Stripe caps metadata at 50 keys and 500 characters per value, and
   * anything longer is rejected — so the caller trims before it gets here.
   */
  metadata: StripeFormParams;
  /**
   * Our own id for the gift row, echoed back verbatim on every webhook event.
   * Stripe treats `client_reference_id` as an opaque string it never inspects,
   * which makes it the one field the connected account cannot rewrite the way
   * it can rewrite metadata — so the settle path reads this first.
   */
  clientReferenceId: string;
  /**
   * Makes a retried create return the FIRST session rather than a second one.
   * The caller owns it because only the caller knows what "the same attempt"
   * means — here, one guest's one press.
   */
  idempotencyKey: string;
  /**
   * Unix seconds at which Stripe closes the page. A page stays payable until
   * then whatever changes here meanwhile, so the caller keeps it short; Stripe
   * refuses less than 30 minutes ahead.
   */
  expiresAt: number;
}

/** A hosted Checkout page, waiting for a card. */
export interface StripeCheckoutSession {
  id: string;
  url: string;
}

export interface RetrieveCheckoutSessionInput {
  /** The couple's connected account the session was created on. */
  accountId: string;
  sessionId: string;
}

/** Everything this product asks Stripe to do. Injected, so tests need no network. */
export interface StripeClient {
  createAccount(input: CreateAccountInput): Effect.Effect<StripeAccount, StripeError>;
  createAccountLink(input: CreateAccountLinkInput): Effect.Effect<StripeAccountLink, StripeError>;
  retrieveAccount(accountId: string): Effect.Effect<StripeAccount, StripeError>;
  createCheckoutSession(
    input: CreateCheckoutSessionInput,
  ): Effect.Effect<StripeCheckoutSession, StripeError>;
  /**
   * Read a session back. `null` means "there is nothing here to send a guest
   * to" — expired, already paid, or open but with no URL left — which is a
   * normal answer and not an error: the caller mints a fresh session instead.
   */
  retrieveCheckoutSession(
    input: RetrieveCheckoutSessionInput,
  ): Effect.Effect<StripeCheckoutSession | null, StripeError>;
}

interface StripeConfig {
  secretKey: string;
  /** Base origin. Tests point this at a stub; production leaves it alone. */
  apiBase?: string;
  /** Injected `fetch`, for the same reason. */
  fetchImpl?: typeof fetch;
}

/**
 * What a Stripe request body may hold: scalars, and nested groups of them.
 * Named rather than an open dictionary of `unknown`, so a caller cannot hand
 * this a value the encoder would silently stringify as `[object Object]`.
 */
type StripeFormValue = string | number | boolean | null | undefined | StripeFormParams;
export interface StripeFormParams {
  readonly [key: string]: StripeFormValue;
}

/**
 * Form-encode a parameter tree the way Stripe reads it: nested objects become
 * `a[b][c]`, arrays `a[0]`. Written out rather than reached for from a library
 * because it is eight lines and because the encoding IS the API contract —
 * `capabilities[card_payments][requested]` is not a string we want assembled by
 * something whose rules we would then have to check.
 *
 * `null` and `undefined` are DROPPED rather than sent as empty strings: to
 * Stripe an empty string is a value ("unset this field"), which is a different
 * request from not mentioning the field at all.
 */
export function encodeStripeForm(params: StripeFormParams, prefix = ""): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    const path = prefix === "" ? key : `${prefix}[${key}]`;
    if (typeof value === "object") {
      const nested = encodeStripeForm(value, path);
      if (nested !== "") parts.push(nested);
      continue;
    }
    parts.push(`${encodeURIComponent(path)}=${encodeURIComponent(String(value))}`);
  }
  return parts.join("&");
}

function toAccount(raw: unknown): StripeAccount | null {
  const account = raw as {
    id?: unknown;
    charges_enabled?: unknown;
    payouts_enabled?: unknown;
    details_submitted?: unknown;
    default_currency?: unknown;
    type?: unknown;
  };
  if (typeof account?.id !== "string") return null;
  const read: StripeAccount = {
    id: account.id,
    chargesEnabled: account.charges_enabled === true,
    payoutsEnabled: account.payouts_enabled === true,
    detailsSubmitted: account.details_submitted === true,
    defaultCurrency:
      typeof account.default_currency === "string" && account.default_currency.length > 0
        ? account.default_currency.toUpperCase()
        : null,
  };
  if (typeof account.type === "string") read.type = account.type;
  return read;
}

/** One Stripe request: what {@link createStripeTransport} returns. */
export type StripeRequest = (
  method: "GET" | "POST",
  path: string,
  params?: StripeFormParams,
  idempotencyKey?: string,
  stripeAccount?: string,
) => Effect.Effect<unknown, StripeError>;

/**
 * Form-encoded requests to one Stripe host with the platform's secret key: the
 * API (`api.stripe.com`) for the client below, Connect (`connect.stripe.com`)
 * for the OAuth token and deauthorize calls. One `fetch` per call, no retries:
 * every call here happens inside a request a person is waiting on, and
 * Stripe's own idempotency makes a retry the CALLER's decision rather than a
 * hidden one.
 *
 * A refusal keeps Stripe's machine code and never its words. The API's error
 * is an object (`error.code`, else `error.type`); the OAuth endpoints' is a
 * bare string (`error: "invalid_grant"`), beside an `error_description` that
 * quotes the authorization code back. Neither description is read.
 */
export function createStripeTransport(config: {
  secretKey: string;
  base: string;
  fetchImpl?: typeof fetch;
}): StripeRequest {
  const base = config.base;
  const doFetch = config.fetchImpl ?? fetch;

  return function request(
    method: "GET" | "POST",
    path: string,
    params: StripeFormParams = {},
    idempotencyKey?: string,
    stripeAccount?: string,
  ): Effect.Effect<unknown, StripeError> {
    return Effect.gen(function* () {
      const headers = new Headers({
        authorization: `Bearer ${config.secretKey}`,
        "stripe-version": STRIPE_API_VERSION,
      });
      const body = method === "POST" ? encodeStripeForm(params) : undefined;
      if (body !== undefined) headers.set("content-type", "application/x-www-form-urlencoded");
      if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
      if (stripeAccount) headers.set("stripe-account", stripeAccount);

      const controller = new AbortController();

      const { res, payload } = yield* Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: () =>
            doFetch(`${base}${path}`, { method, headers, body, signal: controller.signal }),
          catch: () => new StripeError({ reason: "unreachable" }),
        });
        const json: unknown = yield* Effect.tryPromise({
          try: () => response.json(),
          catch: () => new StripeError({ reason: "unreadable", status: response.status }),
        });
        return { res: response, payload: json };
      }).pipe(
        Effect.onInterrupt(() => Effect.sync(() => controller.abort())),
        Effect.timeoutOrElse({
          duration: STRIPE_CALL_TIMEOUT,
          orElse: () => Effect.fail(new StripeError({ reason: "timeout" })),
        }),
      );

      if (!res.ok) {
        const error = (payload as { error?: unknown })?.error;
        const object = typeof error === "object" && error !== null ? error : null;
        const fields = (object ?? {}) as { code?: unknown; type?: unknown };
        return yield* Effect.fail(
          new StripeError({
            reason: "rejected",
            status: res.status,
            code:
              typeof error === "string"
                ? error
                : typeof fields.code === "string"
                  ? fields.code
                  : typeof fields.type === "string"
                    ? fields.type
                    : undefined,
          }),
        );
      }
      return payload;
    });
  };
}

/**
 * The live client, over {@link createStripeTransport} on the API host.
 */
export function createStripeClient(config: StripeConfig): StripeClient {
  const request = createStripeTransport({
    secretKey: config.secretKey,
    base: config.apiBase ?? STRIPE_API_BASE,
    fetchImpl: config.fetchImpl,
  });

  return {
    createAccount(input) {
      return request(
        "POST",
        "/v1/accounts",
        {
          type: "express",
          country: input.country,
          email: input.email ?? undefined,
          capabilities: {
            card_payments: { requested: true },
            transfers: { requested: true },
          },
          metadata: { weddingId: input.weddingId },
        },
        `cire-account-${input.weddingId}-${input.generation}`,
      ).pipe(
        Effect.flatMap((payload) => {
          const account = toAccount(payload);
          return account
            ? Effect.succeed(account)
            : Effect.fail(new StripeError({ reason: "unexpected account payload" }));
        }),
      );
    },

    createAccountLink(input) {
      return request("POST", "/v1/account_links", {
        account: input.accountId,
        refresh_url: input.refreshUrl,
        return_url: input.returnUrl,
        type: "account_onboarding",
      }).pipe(
        Effect.flatMap((payload) => {
          const link = payload as { url?: unknown; expires_at?: unknown };
          return typeof link?.url === "string" && typeof link.expires_at === "number"
            ? Effect.succeed({ url: link.url, expiresAt: link.expires_at })
            : Effect.fail(new StripeError({ reason: "unexpected account link payload" }));
        }),
      );
    },

    createCheckoutSession(input) {
      return request(
        "POST",
        "/v1/checkout/sessions",
        {
          mode: "payment",
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          line_items: {
            0: {
              quantity: 1,
              price_data: {
                currency: input.currency.toLowerCase(),
                unit_amount: toStripeAmount(input.amountMinor, input.currency),
                product_data: { name: input.productName },
              },
            },
          },
          client_reference_id: input.clientReferenceId,
          expires_at: input.expiresAt,
          metadata: input.metadata,
          payment_intent_data: { metadata: input.metadata },
        },
        input.idempotencyKey,
        input.accountId,
      ).pipe(
        Effect.flatMap((payload) => {
          const session = payload as { id?: unknown; url?: unknown };
          return typeof session?.id === "string" && typeof session.url === "string"
            ? Effect.succeed({ id: session.id, url: session.url })
            : Effect.fail(new StripeError({ reason: "unexpected checkout session payload" }));
        }),
      );
    },

    retrieveCheckoutSession(input) {
      return request(
        "GET",
        `/v1/checkout/sessions/${encodeURIComponent(input.sessionId)}`,
        {},
        undefined,
        input.accountId,
      ).pipe(
        Effect.map((payload) => {
          const session = payload as { id?: unknown; url?: unknown; status?: unknown };
          if (session?.status !== "open") return null;
          return typeof session.id === "string" && typeof session.url === "string"
            ? { id: session.id, url: session.url }
            : null;
        }),
      );
    },

    retrieveAccount(accountId) {
      return request("GET", `/v1/accounts/${encodeURIComponent(accountId)}`).pipe(
        Effect.flatMap((payload) => {
          const account = toAccount(payload);
          return account
            ? Effect.succeed(account)
            : Effect.fail(new StripeError({ reason: "unexpected account payload" }));
        }),
      );
    },
  };
}

/**
 * Build a client from the Worker's environment, or `null` when Stripe is not
 * configured. `null` is a first-class answer, not a failure: it is what every
 * deployment without a Stripe account is, including local development, and the
 * routes read it as "this surface does not exist here".
 */
export function createStripeClientFromEnv(
  env: { STRIPE_SECRET_KEY?: string },
  local: { apiBase?: string } = {},
): StripeClient | null {
  const key = env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  return createStripeClient({ secretKey: key, apiBase: local.apiBase });
}

interface ParsedSignatureHeader {
  timestamp: number;
  signatures: string[];
}

function parseSignatureHeader(header: string): ParsedSignatureHeader | null {
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, value] = part.split("=", 2);
    if (key?.trim() === "t" && value) {
      const parsed = Number.parseInt(value, 10);
      if (Number.isFinite(parsed)) timestamp = parsed;
    }
    if (key?.trim() === "v1" && value) signatures.push(value.trim());
  }
  if (timestamp === null || signatures.length === 0) return null;
  return { timestamp, signatures };
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Verify a webhook delivery, and return its parsed body.
 *
 * THE RAW BODY IS THE SUBJECT. The signature is over the exact bytes Stripe
 * sent, so this takes the request's TEXT and parses it afterwards — a body that
 * has been through `JSON.parse` and back has already lost the property being
 * checked (key order, whitespace, number formatting), and the check would fail
 * for reasons that look like an attack.
 *
 * THREE THINGS ARE CHECKED, and all three matter:
 *  - the header parses (a missing `t` or `v1` is not "no match", it is malformed);
 *  - the digest matches, compared without a length- or value-dependent early
 *    exit;
 *  - the timestamp is inside the tolerance window. A valid signature is valid
 *    forever, so without this a captured delivery can be replayed at any point
 *    in the future — against a handler that grants tiers or records
 *    money, which is exactly the handler this exists for.
 */
export function verifyStripeWebhook(input: {
  payload: string;
  signatureHeader: string | null;
  secret: string | null;
  /** Unix seconds. Injected so the tolerance window is testable. */
  now: number;
  toleranceSeconds?: number;
}): Effect.Effect<unknown, StripeSignatureError> {
  return Effect.gen(function* () {
    if (!input.secret) {
      return yield* Effect.fail(new StripeSignatureError({ reason: "unconfigured" }));
    }
    if (!input.signatureHeader) {
      return yield* Effect.fail(new StripeSignatureError({ reason: "malformed" }));
    }
    const parsed = parseSignatureHeader(input.signatureHeader);
    if (!parsed) return yield* Effect.fail(new StripeSignatureError({ reason: "malformed" }));

    const tolerance = input.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
    if (Math.abs(input.now - parsed.timestamp) > tolerance) {
      return yield* Effect.fail(new StripeSignatureError({ reason: "too-old" }));
    }

    const key = yield* Effect.promise(() =>
      crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(input.secret as string),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      ),
    );
    const digest = yield* Effect.promise(() =>
      crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(`${parsed.timestamp}.${input.payload}`),
      ),
    );
    const expected = toHex(digest);
    // WARNING: compare every signature with no early exit, so the loop's timing never shows which one matched.
    let matched = false;
    for (const candidate of parsed.signatures) {
      if (timingSafeEqualHex(candidate, expected)) matched = true;
    }
    if (!matched) return yield* Effect.fail(new StripeSignatureError({ reason: "no-match" }));

    return yield* Effect.try({
      try: () => JSON.parse(input.payload) as unknown,
      catch: () => new StripeSignatureError({ reason: "malformed" }),
    });
  });
}
