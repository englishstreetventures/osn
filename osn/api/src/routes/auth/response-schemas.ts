/**
 * Shared TypeBox response schemas for every route that funnels its failures
 * through `publicError` — the auth groups, and also account erasure, account
 * export and profiles, which sit outside `routes/auth/` but answer with the
 * same envelope. The split against `routes/response-schemas.ts` is by envelope,
 * not by folder: that file serves the groups whose `error` field IS the
 * human-readable message.
 *
 * These exist for one reason: `@elysiajs/openapi` can only describe a
 * response it has a schema for. Without them every operation in
 * `shared/openapi/osn.json` generates with an empty `responses` object,
 * and a generated client (Swift, TS, anything) gets back `Void`.
 *
 * Two things to know before adding one.
 *
 * 1. Elysia VALIDATES and CLEANS against `response:` at runtime. A key the
 *    schema doesn't declare is deleted from the body before it is sent, and
 *    a value that doesn't type-check 500s the route. A wrong schema here is
 *    a silent data-loss bug, not a docs bug. Model what the handler actually
 *    returns, not what you wish it returned.
 * 2. The schema is checked against the PRE-serialisation value. A `Date`
 *    never satisfies `t.String({ format: "date-time" })` — the handler has
 *    to `.toISOString()` first.
 */

import { t } from "elysia";

/**
 * The uniform public error envelope. Every auth handler funnels failures
 * through `publicError` (`lib/public-error.ts`), the rate-limit gate, or
 * the Turnstile gate, and all three emit `{ error }` with an optional
 * human-readable `message`. Covers 400, 401, 403, 404, 409, 422, 429 and
 * 500 alike, so routes reuse this single const at every error status.
 */
export const errorResponse = t.Object({
  error: t.String(),
  message: t.Optional(t.String()),
});

/**
 * The OAuth/OIDC error envelope — `{ error, error_description }` per RFC 6749
 * §5.2, which is NOT the `{ error, message }` shape the rest of this API uses.
 *
 * Both keys of both shapes are declared here because the OIDC routes emit both
 * envelopes at the same status. A route's own refusals carry
 * `error_description`; the rate-limit gate and `handleError` fall through the
 * same status with `message`. Elysia deletes any key the schema omits, so a
 * schema carrying only the RFC pair would silently blank the message on a 429
 * or a 500. The superset costs one optional field and cannot lose either.
 */
export const oidcErrorResponse = t.Object({
  error: t.String(),
  error_description: t.Optional(t.String()),
  message: t.Optional(t.String()),
});

/**
 * A session envelope WITHOUT the refresh token — the return shape of
 * `toTokenResponseCookieOnly`. The refresh token lives only in the
 * HttpOnly cookie, which is why it is absent here and must stay
 * absent: adding it to the schema would not leak it (Elysia only strips,
 * never invents), but it would document a field first-party clients must
 * never look for.
 */
export const tokenResponse = t.Object({
  access_token: t.String(),
  token_type: t.Literal("Bearer"),
  expires_in: t.Number(),
  scope: t.String(),
});

/** `PublicProfile` from `services/auth/types.ts`. */
export const publicProfile = t.Object({
  id: t.String(),
  handle: t.String(),
  email: t.String(),
  displayName: t.Union([t.String(), t.Null()]),
  avatarUrl: t.Union([t.String(), t.Null()]),
});

/** `SessionSummary` from `services/auth/types.ts`. Timestamps are Unix seconds. */
export const sessionSummary = t.Object({
  id: t.String(),
  uaLabel: t.Union([t.String(), t.Null()]),
  signedInAt: t.Number(),
  lastUsedAt: t.Union([t.Number(), t.Null()]),
  expiresAt: t.Number(),
  isCurrent: t.Boolean(),
});

/**
 * `PublicKeyCredentialDescriptorJSON` — one entry of `allowCredentials`.
 * `transports` is whatever the authenticator reported at registration, so
 * it is a plain string array rather than an enum: the WebAuthn transport
 * list grows (`hybrid` post-dates `internal`), and an enum here would make
 * a future browser's value fail response validation and 500 the ceremony.
 */
export const publicKeyCredentialDescriptor = t.Object({
  id: t.String(),
  type: t.Literal("public-key"),
  transports: t.Optional(t.Array(t.String())),
});

/**
 * `PublicKeyCredentialRequestOptionsJSON` — the assertion ceremony options
 * handed to `navigator.credentials.get()` on the web and to
 * `ASAuthorizationPlatformPublicKeyCredentialProvider` on iOS.
 *
 * Modelled field by field rather than as `t.Any()` on purpose: `t.Any()`
 * generates an opaque JSON blob in the client, and the iOS client needs
 * `challenge`, `rpId`, `allowCredentials` and `userVerification` as typed
 * values to build a request at all. Only `challenge` is required — the
 * others are optional in the spec, and `@simplewebauthn/server` omits any
 * it wasn't asked for.
 */
export const publicKeyCredentialRequestOptions = t.Object({
  challenge: t.String(),
  timeout: t.Optional(t.Number()),
  rpId: t.Optional(t.String()),
  allowCredentials: t.Optional(t.Array(publicKeyCredentialDescriptor)),
  userVerification: t.Optional(t.String()),
});

/**
 * `PublicKeyCredentialCreationOptionsJSON` — the registration ceremony
 * options handed to `navigator.credentials.create()`.
 *
 * Every field `@simplewebauthn/server@14` can emit is declared, because a
 * field this schema omits is DELETED from the response and the ceremony
 * then fails in the browser rather than in a test. Checked against
 * `generateRegistrationOptions`' literal return: `challenge`, `rp`, `user`,
 * `pubKeyCredParams`, `timeout`, `attestation`, `excludeCredentials`,
 * `authenticatorSelection`, `extensions` and `hints`. `attestationFormats`
 * is in the type but not in that return — declared anyway, so a library
 * upgrade that starts emitting it doesn't silently drop it.
 *
 * The enum-ish members (`attestation`, `residentKey`, `userVerification`,
 * `hints`, transports) stay plain strings for the same reason as
 * `publicKeyCredentialDescriptor.transports`: WebAuthn's vocabularies grow,
 * and a value outside a hard-coded enum would 500 the ceremony.
 */
export const publicKeyCredentialCreationOptions = t.Object({
  rp: t.Object({ name: t.String(), id: t.Optional(t.String()) }),
  user: t.Object({ id: t.String(), name: t.String(), displayName: t.String() }),
  challenge: t.String(),
  pubKeyCredParams: t.Array(t.Object({ alg: t.Number(), type: t.Literal("public-key") })),
  timeout: t.Optional(t.Number()),
  excludeCredentials: t.Optional(t.Array(publicKeyCredentialDescriptor)),
  authenticatorSelection: t.Optional(
    t.Object({
      authenticatorAttachment: t.Optional(t.String()),
      requireResidentKey: t.Optional(t.Boolean()),
      residentKey: t.Optional(t.String()),
      userVerification: t.Optional(t.String()),
    }),
  ),
  hints: t.Optional(t.Array(t.String())),
  attestation: t.Optional(t.String()),
  attestationFormats: t.Optional(t.Array(t.String())),
  // `credProps` is injected unconditionally by the library. Other extensions
  // are client-input blobs with no fixed shape, so the object passes them
  // through instead of enumerating a spec surface that changes per browser.
  extensions: t.Optional(
    t.Object({ credProps: t.Optional(t.Boolean()) }, { additionalProperties: true }),
  ),
});

/** `PasskeySummary` from `services/auth/types.ts`. Timestamps are Unix seconds. */
export const passkeySummary = t.Object({
  id: t.String(),
  label: t.Union([t.String(), t.Null()]),
  aaguid: t.Union([t.String(), t.Null()]),
  transports: t.Union([t.Array(t.String()), t.Null()]),
  backupEligible: t.Union([t.Boolean(), t.Null()]),
  backupState: t.Union([t.Boolean(), t.Null()]),
  createdAt: t.Number(),
  lastUsedAt: t.Union([t.Number(), t.Null()]),
});

/**
 * `SecurityEventSummary` from `services/auth/types.ts`. `kind` is a string
 * rather than an enum of `SecurityEventKind`: the list grows with every new
 * notifiable action, and an unlisted kind would 500 the banner that exists
 * to report exactly that kind of event.
 */
export const securityEventSummary = t.Object({
  id: t.String(),
  kind: t.String(),
  createdAt: t.Number(),
  uaLabel: t.Union([t.String(), t.Null()]),
  ipHash: t.Union([t.String(), t.Null()]),
});

/** Both step-up ceremonies mint the same envelope. `expires_in` is seconds. */
export const stepUpTokenResponse = t.Object({
  step_up_token: t.String(),
  expires_in: t.Number(),
});

/**
 * `OwnedClientSummary` from `services/auth/oidc.ts` — a relying party as shown
 * to the account that registered it. `confidential` is derived (a secret hash
 * exists), never the hash itself. Timestamps are Unix seconds.
 */
export const ownedClientSummary = t.Object({
  clientId: t.String(),
  name: t.String(),
  logoUrl: t.Union([t.String(), t.Null()]),
  redirectUris: t.Array(t.String()),
  sectorIdentifier: t.String(),
  confidential: t.Boolean(),
  createdAt: t.Number(),
  disabledAt: t.Union([t.Number(), t.Null()]),
});

/**
 * `OidcConnectionSummary` from `services/auth/oidc.ts` — one row of "apps you
 * have authorised". `clientName` is nullable only for a consent whose client
 * row was deleted underneath it. `manageDataUrl` is the app's own
 * remove-my-data screen, null unless an operator set one that passes the read
 * rule (`services/auth/client-links.ts`).
 */
export const oidcConnectionSummary = t.Object({
  clientId: t.String(),
  clientName: t.Union([t.String(), t.Null()]),
  logoUrl: t.Union([t.String(), t.Null()]),
  profileId: t.String(),
  scope: t.String(),
  grantedAt: t.Number(),
  manageDataUrl: t.Union([t.String(), t.Null()], {
    description:
      "Where the person removes their data from this app, on an origin the app's registration holds; null when it has none",
  }),
});

/**
 * `OidcTokenResponse` from `services/auth/oidc.ts`. Deliberately unlike
 * `tokenResponse` above: this one carries an `id_token` and never a refresh
 * token, and its access token never holds the `osn-access` audience, so a
 * relying party's token cannot reach a first-party route.
 */
export const oidcTokenResponse = t.Object({
  access_token: t.String(),
  id_token: t.String(),
  token_type: t.Literal("Bearer"),
  expires_in: t.Number(),
  scope: t.String(),
});

/**
 * The 403 from a failed step-up gate on `DELETE /account` and
 * `GET /account/export`.
 *
 * `error` is always the literal `step_up_required`. `detail` appears only when
 * a step-up token WAS supplied and the verifier rejected it, and carries
 * `publicError`'s own envelope — so a client can tell "you need to re-auth"
 * from "the token you sent was expired or minted for another purpose". Absent
 * when no token was supplied at all.
 *
 * Declared as its own const rather than reusing `errorResponse`, because
 * Elysia deletes any key the schema omits: an `errorResponse` here would
 * silently drop `detail` on the wire.
 */
export const stepUpRequiredResponse = t.Object({
  error: t.String(),
  message: t.Optional(t.String()),
  detail: t.Optional(
    t.Object({
      error: t.String(),
      message: t.Optional(t.String()),
    }),
  ),
});

/**
 * `DELETE /account` at 202. `scheduled_for` is Unix seconds — the moment the
 * grace window closes and the hard delete becomes eligible, not the moment of
 * the request.
 *
 * `already_pending` is what makes the endpoint idempotent: a second call inside
 * the window returns the FIRST call's schedule with the flag set, rather than
 * moving the date or erroring.
 */
export const accountDeletionScheduledResponse = t.Object({
  scheduled_for: t.Number(),
  already_pending: t.Boolean(),
});

/**
 * `GET /account/deletion-status`. A closed union, not one object with optional
 * fields: `scheduledFor` and `softDeletedAt` exist together or not at all, and
 * a client that switches on `scheduled` can never read a half-populated row.
 *
 * Both timestamps are Unix seconds. Note the camelCase — this body comes
 * straight off the service's return type, unlike the snake_case `scheduled_for`
 * of the deletion request above. Inconsistent, and worth settling before an
 * external client depends on either; the schema records what ships today.
 */
export const accountDeletionStatusResponse = t.Union([
  t.Object({ scheduled: t.Literal(false) }),
  t.Object({
    scheduled: t.Literal(true),
    scheduledFor: t.Number(),
    softDeletedAt: t.Number(),
  }),
]);

/**
 * One thing the person must know about, or answer, before their account is
 * deleted: an organisation one of their profiles owns (`app: "osn"`), or
 * something an app holds (`app` names it). `id` is the action id a
 * `DELETE /account` choice names: `osn:organisation:<orgId>`, or `<app>:…`.
 * `choices` lists what the person may answer, each with a plain sentence and
 * the date the data it keeps is erased (null when it keeps nothing past the
 * deletion); an action with no choices is shown for information only.
 * `default_choice` is what happens with no answer, and null on an action with
 * choices means the deletion waits for one. `link` is where the person can
 * deal with it in the app. `organisation`, `successor` and `candidates` come
 * with an organisation only: `successor` is the member it passes to with no
 * successor named, null when no one from another account is a member;
 * `candidates` are the members a `successor` answer may name, in succession
 * order, at most 50.
 */
export const accountDeletionOpenAction = t.Object({
  id: t.String(),
  app: t.String(),
  kind: t.String(),
  label: t.String(),
  choices: t.Array(
    t.Object({
      choice: t.String(),
      description: t.String(),
      erased_on: t.Union([t.Number(), t.Null()]),
    }),
  ),
  default_choice: t.Union([t.String(), t.Null()]),
  link: t.Union([t.String(), t.Null()]),
  organisation: t.Optional(t.Object({ id: t.String(), handle: t.String(), name: t.String() })),
  successor: t.Optional(
    t.Union([
      t.Object({
        profile_id: t.String(),
        handle: t.String(),
        display_name: t.Union([t.String(), t.Null()]),
        role: t.Union([t.Literal("admin"), t.Literal("member")]),
      }),
      t.Null(),
    ]),
  ),
  candidates: t.Optional(
    t.Array(
      t.Object({
        profile_id: t.String(),
        handle: t.String(),
        display_name: t.Union([t.String(), t.Null()]),
        role: t.Union([t.Literal("admin"), t.Literal("member")]),
      }),
    ),
  ),
});

/**
 * `GET /account/deletion-preview`: every open action of the account,
 * organisations oldest first, then each app's; and each app that could not be
 * asked, which holds the deletion until it answers.
 */
export const accountDeletionPreviewResponse = t.Object({
  open_actions: t.Array(accountDeletionOpenAction),
  could_not_check: t.Array(t.String()),
});

/**
 * `DELETE /account` at 409: `session_stale` (the access token's session has
 * ended); `could_not_check` (an app could not be asked) or `stale_choices` (an
 * answer names an app action the fresh preview no longer lists), each with
 * the fresh preview; or `open_actions` with the actions that still need an
 * answer.
 */
export const accountDeletionConflictResponse = t.Object({
  error: t.String(),
  message: t.Optional(t.String()),
  open_actions: t.Optional(t.Array(accountDeletionOpenAction)),
  could_not_check: t.Optional(t.Array(t.String())),
});

/**
 * `DELETE /account` at 400: `handle_mismatch`, `invalid_choice` with the
 * `action` whose answer was refused, or whatever `publicError` maps a service
 * failure to.
 */
export const accountDeletionBadRequestResponse = t.Object({
  error: t.String(),
  message: t.Optional(t.String()),
  action: t.Optional(t.String()),
});

/**
 * `POST /account/restore`. A 200 with `cancelled: false` is a real outcome, not
 * an error: there was no pending deletion, or — the case that matters — the
 * grace window had already closed, so the downstream purge may be under way and
 * the account is past resurrecting. A client must read the flag, not the status.
 */
export const accountRestoreResponse = t.Object({
  cancelled: t.Boolean(),
});
