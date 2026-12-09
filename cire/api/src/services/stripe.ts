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

/**
 * A PLATFORM Checkout Session — cire as the merchant of record, for an upgrade
 * purchase. The opposite of {@link CreateCheckoutSessionInput}, which is a
 * DIRECT charge on a couple's connected account for a gift, and the reason this
 * is a separate input rather than that one widened: it carries no `accountId`
 * (so no `Stripe-Account` header, so the charge is the platform's), and it
 * names a Price the deployment configured rather than pricing a line inline.
 */
export interface CreatePlatformCheckoutSessionInput {
  /** A `price_...` from configuration. cire-api holds no money amount. */
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  /**
   * Our own purchase id, echoed back untouched on every webhook event. Stripe
   * treats it as opaque, and — unlike `metadata` — nothing on a connected
   * account's side can rewrite it, so the settle path reads this first.
   */
  clientReferenceId: string;
  metadata: StripeFormParams;
  /** Makes a retried create return the FIRST session rather than a second one. */
  idempotencyKey: string;
}

/**
 * What a Checkout Session is doing now, as this product needs to read it.
 *
 * `complete` and `expired` are deliberately kept apart, which is why the
 * platform probe does not reuse {@link StripeClient.retrieveCheckoutSession} —
 * that one collapses every non-`open` state to `null`. For a gift that is
 * right: a second contribution is a legitimate second gift, so "not open" just
 * means "mint a fresh one". For an upgrade the two states need opposite
 * answers. A `complete` session whose webhook has not landed yet means the
 * money has very likely moved, so the answer is "wait", not "pay again" —
 * treating it as dead mints a second payment page and charges twice for one
 * tier. Only `expired` is safe to replace.
 */
export type PlatformSessionState =
  | { status: "open"; id: string; url: string }
  | {
      status: "complete";
      /**
       * What the session paid, as Stripe reports it. The daily reconciliation
       * settles a session whose webhook never landed from this alone. Absent
       * reads as unpaid.
       */
      payment?: PlatformSessionPayment;
    }
  | {
      status: "expired";
      /**
       * Stripe's own status. `expired` is also the answer for an open session
       * with no URL left and for a status this code does not know, so a caller
       * that closes a row for good reads this, not `status`.
       */
      stripeStatus?: string | null;
    };

/** What a complete platform session took. */
export interface PlatformSessionPayment {
  /** `payment_status === "paid"`, and nothing else. */
  paid: boolean;
  amountMinor: number | null;
  /** As Stripe sends it, lower-case. */
  currency: string | null;
  paymentIntentId: string | null;
  /** The charge has been refunded in full already — by a person, or by cire. */
  refunded: boolean;
}

/** A refund of a platform charge. */
export interface CreatePlatformRefundInput {
  /** The PaymentIntent the Checkout Session created. Refunded in full. */
  paymentIntentId: string;
  metadata: StripeFormParams;
  /** One per purchase, so a refund that ran but timed out here comes back
   *  with its id rather than as a second attempt. */
  idempotencyKey: string;
}

/** Enough of a Price to show it. The amount lives at Stripe, never here. */
export interface StripePrice {
  unitAmountMinor: number;
  /** Upper-case ISO, as every currency is at this product's boundary. */
  currency: string;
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
  createPlatformCheckoutSession(
    input: CreatePlatformCheckoutSessionInput,
  ): Effect.Effect<StripeCheckoutSession, StripeError>;
  /**
   * Read a platform session back as a STATE, not a nullable URL — see
   * {@link PlatformSessionState} for why the distinction is load-bearing here
   * and not for gifts.
   */
  retrievePlatformCheckoutSession(
    sessionId: string,
    options?: { withPayment?: boolean },
  ): Effect.Effect<PlatformSessionState, StripeError>;
  /**
   * Close an open platform session so it can no longer be paid. Succeeds only
   * when Stripe answers with the session expired; a session that completed
   * first is refused by Stripe and arrives as a `StripeError`, which the caller
   * must read as "it may have been paid", never as "it is gone".
   */
  expirePlatformCheckoutSession(sessionId: string): Effect.Effect<void, StripeError>;
  /**
   * Refund a platform charge in full. Succeeds once Stripe has accepted the
   * refund (`succeeded`, `pending` or `requires_action`); one that comes back
   * `failed` or `canceled` is a failure, as is every refusal, which keeps
   * Stripe's code (`charge_already_refunded`, `charge_disputed`, …).
   */
  createPlatformRefund(
    input: CreatePlatformRefundInput,
  ): Effect.Effect<{ id: string }, StripeError>;
  /**
   * The refund of a platform PaymentIntent that names `purchaseId` in its
   * metadata — one cire made — or `null` when none does.
   */
  findPlatformRefund(
    paymentIntentId: string,
    purchaseId: string,
  ): Effect.Effect<{ id: string } | null, StripeError>;
  /** The configured price of an upgrade, read from Stripe rather than stored. */
  retrievePrice(priceId: string): Effect.Effect<StripePrice, StripeError>;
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
                unit_amount: input.amountMinor,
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

    createPlatformCheckoutSession(input) {
      return request(
        "POST",
        "/v1/checkout/sessions",
        {
          mode: "payment",
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          line_items: { 0: { quantity: 1, price: input.priceId } },
          payment_method_types: { 0: "card" },
          client_reference_id: input.clientReferenceId,
          metadata: input.metadata,
        },
        input.idempotencyKey,
      ).pipe(
        Effect.flatMap((payload) => {
          const session = payload as { id?: unknown; url?: unknown };
          return typeof session?.id === "string" && typeof session.url === "string"
            ? Effect.succeed({ id: session.id, url: session.url })
            : Effect.fail(new StripeError({ reason: "unexpected checkout session payload" }));
        }),
      );
    },

    retrievePlatformCheckoutSession(sessionId, options = {}) {
      const path = `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`;
      return request(
        "GET",
        options.withPayment === true ? `${path}?expand%5B%5D=payment_intent.latest_charge` : path,
      ).pipe(
        Effect.map((payload): PlatformSessionState => {
          const session = payload as { id?: unknown; url?: unknown; status?: unknown };
          if (session?.status === "open") {
            return typeof session.id === "string" && typeof session.url === "string"
              ? { status: "open", id: session.id, url: session.url }
              : { status: "expired", stripeStatus: "open" };
          }
          const text = (value: unknown) =>
            typeof value === "string" && value !== "" ? value : null;
          if (session?.status !== "complete") {
            return { status: "expired", stripeStatus: text(session?.status) };
          }
          const paid = payload as {
            payment_status?: unknown;
            amount_total?: unknown;
            currency?: unknown;
            payment_intent?: unknown;
          };
          const intent =
            typeof paid.payment_intent === "object" && paid.payment_intent !== null
              ? (paid.payment_intent as { id?: unknown; latest_charge?: unknown })
              : null;
          const charge =
            typeof intent?.latest_charge === "object" && intent.latest_charge !== null
              ? (intent.latest_charge as { refunded?: unknown })
              : null;
          return {
            status: "complete",
            payment: {
              paid: paid.payment_status === "paid",
              amountMinor: typeof paid.amount_total === "number" ? paid.amount_total : null,
              currency: text(paid.currency),
              paymentIntentId: intent ? text(intent.id) : text(paid.payment_intent),
              refunded: charge?.refunded === true,
            },
          };
        }),
      );
    },

    expirePlatformCheckoutSession(sessionId) {
      return request(
        "POST",
        `/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`,
        {},
        `cire-upgrade-expire-${sessionId}`,
      ).pipe(
        Effect.flatMap((payload) => {
          const session = payload as { status?: unknown };
          return session?.status === "expired"
            ? Effect.void
            : Effect.fail(new StripeError({ reason: "unexpected expire payload" }));
        }),
      );
    },

    createPlatformRefund(input) {
      return request(
        "POST",
        "/v1/refunds",
        { payment_intent: input.paymentIntentId, metadata: input.metadata },
        input.idempotencyKey,
      ).pipe(
        Effect.flatMap((payload) => {
          const refund = payload as { id?: unknown; status?: unknown };
          return typeof refund?.id === "string" &&
            refund.status !== "failed" &&
            refund.status !== "canceled"
            ? Effect.succeed({ id: refund.id })
            : Effect.fail(new StripeError({ reason: "unexpected refund payload" }));
        }),
      );
    },

    findPlatformRefund(paymentIntentId, purchaseId) {
      return request(
        "GET",
        `/v1/refunds?payment_intent=${encodeURIComponent(paymentIntentId)}&limit=100`,
      ).pipe(
        Effect.map((payload) => {
          const list = (payload as { data?: unknown })?.data;
          const refunds = Array.isArray(list) ? list : [];
          for (const item of refunds) {
            const refund = item as { id?: unknown; metadata?: { purchaseId?: unknown } };
            if (typeof refund?.id === "string" && refund.metadata?.purchaseId === purchaseId) {
              return { id: refund.id };
            }
          }
          return null;
        }),
      );
    },

    retrievePrice(priceId) {
      return request("GET", `/v1/prices/${encodeURIComponent(priceId)}`).pipe(
        Effect.flatMap((payload) => {
          const price = payload as { unit_amount?: unknown; currency?: unknown };
          return typeof price?.unit_amount === "number" && typeof price.currency === "string"
            ? Effect.succeed({
                unitAmountMinor: price.unit_amount,
                currency: price.currency.toUpperCase(),
              })
            : Effect.fail(new StripeError({ reason: "unexpected price payload" }));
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
