import { t } from "elysia";

/**
 * The error envelope shared by every group in this file. Unlike the auth
 * surface's `{ error, message }`, `error` here IS the message: the routes pass
 * the caller either a fixed string ("Unauthorized", "Profile not found",
 * "Forbidden", "Too many requests") or the output of `makeSafeError`, which
 * surfaces a tagged domain-error message and swallows everything else.
 *
 * Every status uses it, including 500 — `resolveHandle` / `resolveOrg` catch
 * their own failures, set 500, and the handler returns the same shape.
 */
export const errorResponse = t.Object({
  error: t.String(),
});

/** `{ ok: true }` — what a mutation with nothing to report returns. */
export const okResponse = t.Object({
  ok: t.Boolean(),
});

/**
 * `profileProjection` in `routes/graph.ts` — the three fields the graph is
 * allowed to reveal about somebody else. Email is deliberately absent: a
 * connection list is not an address book, and adding it here would leak it
 * from ten endpoints at once.
 */
export const graphProfileSummary = t.Object({
  id: t.String(),
  handle: t.String(),
  displayName: t.Union([t.String(), t.Null()]),
});

/** A connection: the other profile, plus when the two were connected. */
export const graphConnectionSummary = t.Object({
  id: t.String(),
  handle: t.String(),
  displayName: t.Union([t.String(), t.Null()]),
  connectedAt: t.String({ format: "date-time" }),
});

/**
 * A connection request, incoming or outgoing. Both directions carry the same
 * fields — which profile it concerns is decided by the endpoint, not the body.
 */
export const graphRequestSummary = t.Object({
  id: t.String(),
  handle: t.String(),
  displayName: t.Union([t.String(), t.Null()]),
  requestedAt: t.String({ format: "date-time" }),
});

/**
 * The return of `getConnectionStatus`. A closed union rather than a plain
 * string, because it genuinely is closed at the service — the four values are
 * the whole type — and a generated client is better off with an enum it can
 * switch over than a string it has to compare.
 */
export const graphConnectionStatus = t.Union([
  t.Literal("none"),
  t.Literal("pending_sent"),
  t.Literal("pending_received"),
  t.Literal("connected"),
]);

/**
 * `orgProjection` in `routes/organisation.ts`. The organisation's own id is
 * deliberately absent — every organisation route addresses it by handle, so
 * publishing the internal id would invite clients to key on something the
 * public surface never accepts back.
 */
export const organisationSummary = t.Object({
  handle: t.String(),
  name: t.String(),
  description: t.Union([t.String(), t.Null()]),
  avatarUrl: t.Union([t.String(), t.Null()]),
  createdAt: t.String({ format: "date-time" }),
  updatedAt: t.String({ format: "date-time" }),
});

/**
 * A row of the member roster. Narrower than the graph's profile summary: no
 * profile id, because membership is managed by handle throughout.
 *
 * `role` is the same closed union the `organisation_members.role` column
 * declares, and the same one the invite and update-role request bodies accept
 * — a client can round-trip a value it read here straight back into a PATCH.
 */
export const organisationMemberSummary = t.Object({
  handle: t.String(),
  displayName: t.Union([t.String(), t.Null()]),
  role: t.Union([t.Literal("admin"), t.Literal("member")]),
  joinedAt: t.String({ format: "date-time" }),
});

/**
 * A live invite or ownership offer to the caller's profile, as `GET
 * /organisations` lists it. `kind: "ownership"` offers the organisation
 * itself to a member; `role` is then always `admin`. Every name but the
 * organisation's is a handle.
 */
export const organisationPendingInvite = t.Object({
  kind: t.Union([t.Literal("member"), t.Literal("ownership")]),
  role: t.Union([t.Literal("admin"), t.Literal("member")]),
  expiresAt: t.String({ format: "date-time" }),
  organisation: t.Object({
    handle: t.String(),
    name: t.String(),
    avatarUrl: t.Union([t.String(), t.Null()]),
  }),
  inviter: t.Object({
    handle: t.String(),
    displayName: t.Union([t.String(), t.Null()]),
  }),
});

/**
 * A live invite or ownership offer of an organisation, as its admins list it;
 * also the standing offer that `GET /organisations/:handle` sends its owner
 * alone, and the offer the offer route answers with.
 */
export const organisationInviteListing = t.Object({
  kind: t.Union([t.Literal("member"), t.Literal("ownership")]),
  role: t.Union([t.Literal("admin"), t.Literal("member")]),
  expiresAt: t.String({ format: "date-time" }),
  createdAt: t.String({ format: "date-time" }),
  invitee: t.Object({
    handle: t.String(),
    displayName: t.Union([t.String(), t.Null()]),
  }),
  inviterHandle: t.String(),
});

/**
 * The caller's own standing in an organisation, which a client reads to offer
 * only the actions the routes would allow: editing is an admin's, deleting and
 * removing an admin the owner's. It says nothing about anyone else, so it
 * tells a caller only what their own writes would already show.
 */
export const organisationCaller = t.Object({
  role: t.Union([t.Literal("admin"), t.Literal("member")]),
  owner: t.Boolean(),
});

/**
 * `Suggestion` from `services/recommendations.ts` — one card in "people you may
 * know". Addressed by handle, not id, like the organisation surface.
 *
 * `reason` names the STRONGEST signal, not the only one: `sharedOrganisation`
 * can be present alongside `reason: "mutual_connections"`, because the card
 * shows both lines. Read them independently.
 *
 * `mutualCount` is a count, never a list. The connection graph is not
 * enumerable through this endpoint — that is the whole reason the suggestion
 * carries a number instead of the names behind it.
 */
export const suggestionSummary = t.Object({
  handle: t.String(),
  displayName: t.Union([t.String(), t.Null()]),
  avatarUrl: t.Union([t.String(), t.Null()]),
  mutualCount: t.Number(),
  reason: t.Union([t.Literal("mutual_connections"), t.Literal("shared_organisation")]),
  sharedOrganisation: t.Union([t.Object({ handle: t.String(), name: t.String() }), t.Null()]),
});

/**
 * `ProfileSearchResult` — one person in the typeahead. `connectionStatus` is
 * the same closed union as `graphConnectionStatus`, deliberately: it lets the
 * result row render Connect / Pending / Connected without a second request per
 * result, and a client can hand the value straight to the graph code it
 * already has.
 */
export const profileSearchResult = t.Object({
  handle: t.String(),
  displayName: t.Union([t.String(), t.Null()]),
  avatarUrl: t.Union([t.String(), t.Null()]),
  connectionStatus: graphConnectionStatus,
});

/**
 * `OrganisationSearchResult` — one organisation in the typeahead. No id, for
 * the same reason `organisationSummary` has none: every organisation route
 * addresses it by handle.
 */
export const organisationSearchResult = t.Object({
  handle: t.String(),
  name: t.String(),
  avatarUrl: t.Union([t.String(), t.Null()]),
  isMember: t.Boolean(),
});
