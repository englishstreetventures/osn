import type { Organisation, Profile } from "@osn/db/schema";
import { DbLive, type Db } from "@osn/db/service";
import { EmailService, makeLogEmailLive, type SendEmailInput } from "@shared/email";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Cause, Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { forkBackground } from "../lib/background";
import { fromEpochSeconds } from "../lib/clock";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { makeSafeError } from "../lib/safe-error";
import { metricOrgInviteEmailSkipped, safeErrorSummary } from "../metrics";
import { createAuthService, type AuthConfig } from "../services/auth";
import { frontendOrigin } from "../services/auth/helpers";
import { createOrganisationService } from "../services/organisation";
import {
  drainOrganisationBilling,
  type OrganisationBillingConfig,
} from "../services/organisation-billing";
import type { MyInvite, OrganisationInviteListing } from "../services/organisation-invites";
import { memoryLimiter, OSN_RATE_LIMITS } from "./auth/limiters";
import {
  errorResponse,
  okResponse,
  organisationCaller,
  organisationInviteListing,
  organisationMemberSummary,
  organisationPendingInvite,
  organisationSummary,
} from "./response-schemas";

/** The organisation routes' limiters. */
export type OrganisationRateLimiters = Readonly<{
  /** Every organisation write, per profile. */
  write: RateLimiterBackend;
  /** Invites and ownership offers, per account: a person's profiles share it. */
  invite: RateLimiterBackend;
  /** Invite and offer emails, per account a day; refused, the invite stands unsent. */
  inviteEmail: RateLimiterBackend;
}>;

/** Default in-memory organisation limiters, single process only. */
export function createDefaultOrgRateLimiters(): OrganisationRateLimiters {
  return {
    write: memoryLimiter(OSN_RATE_LIMITS.orgWrite),
    invite: memoryLimiter(OSN_RATE_LIMITS.orgInvite),
    inviteEmail: memoryLimiter(OSN_RATE_LIMITS.orgInviteEmail),
  };
}

function extractToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

const safeError = makeSafeError(["OrgError", "NotFoundError"]);

const HandleParam = t.Object({
  handle: t.String({ minLength: 1, maxLength: 30, pattern: "^[a-z0-9_]+$" }),
});

const MemberHandleParams = t.Object({
  handle: t.String({ minLength: 1, maxLength: 30, pattern: "^[a-z0-9_]+$" }),
  profileHandle: t.String({ minLength: 1, maxLength: 30, pattern: "^[a-z0-9_]+$" }),
});

const PaginationQuery = t.Object({
  limit: t.Optional(t.String()),
  offset: t.Optional(t.String()),
});

function profileProjection(u: { handle: string; displayName: string | null }) {
  return {
    handle: u.handle,
    displayName: u.displayName ?? null,
  };
}

function orgProjection(o: Organisation) {
  return {
    handle: o.handle,
    name: o.name,
    description: o.description ?? null,
    avatarUrl: o.avatarUrl ?? null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

function myInviteProjection(invite: MyInvite) {
  return {
    kind: invite.kind,
    role: invite.role,
    expiresAt: fromEpochSeconds(invite.expiresAt).toString({ smallestUnit: "millisecond" }),
    organisation: invite.organisation,
    inviter: invite.inviter,
  };
}

function inviteListingProjection(invite: OrganisationInviteListing) {
  return {
    kind: invite.kind,
    role: invite.role,
    expiresAt: fromEpochSeconds(invite.expiresAt).toString({ smallestUnit: "millisecond" }),
    createdAt: invite.createdAt.toISOString(),
    invitee: invite.invitee,
    inviterHandle: invite.inviterHandle,
  };
}

function parsePagination(query: { limit?: string; offset?: string }) {
  const limit = query.limit !== undefined ? parseInt(query.limit, 10) : undefined;
  const offset = query.offset !== undefined ? parseInt(query.offset, 10) : undefined;
  return {
    limit: Number.isFinite(limit) ? limit : undefined,
    offset: Number.isFinite(offset) ? offset : undefined,
  };
}

export function createOrganisationRoutes(
  authConfig: AuthConfig,
  dbLayer: Layer.Layer<Db | EmailService> = Layer.merge(DbLive, makeLogEmailLive().layer),
  loggerLayer: Layer.Layer<never> = Layer.empty,
  rateLimiters: OrganisationRateLimiters = createDefaultOrgRateLimiters(),
  runtime: AppRuntime | undefined,
  billing: OrganisationBillingConfig,
) {
  for (const key of ["write", "invite", "inviteEmail"] as const) {
    if (typeof rateLimiters?.[key]?.check !== "function") {
      throw new Error(`OrganisationRateLimiters.${key} must have a check() method`);
    }
  }

  const auth = createAuthService(authConfig);
  const org = createOrganisationService({ heldHandleDigest: auth.heldHandleDigest });

  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));
  const appUrl = frontendOrigin(authConfig);

  async function requireAuth(
    authorization: string | undefined,
    set: { status?: number | string },
  ): Promise<{ profileId: string; handle: string } | null> {
    const token = extractToken(authorization);
    if (!token) {
      set.status = 401;
      return null;
    }
    try {
      return await Effect.runPromise(Effect.orDie(auth.verifyAccessToken(token)));
    } catch {
      set.status = 401;
      return null;
    }
  }

  async function allowedBy(limiter: RateLimiterBackend, key: string): Promise<boolean> {
    try {
      return await limiter.check(key);
    } catch {
      return false;
    }
  }

  async function requireRateLimit(
    profileId: string,
    set: { status?: number | string },
  ): Promise<boolean> {
    if (!(await allowedBy(rateLimiters.write, profileId))) {
      set.status = 429;
      return false;
    }
    return true;
  }

  async function findAccountId(profileId: string): Promise<string | null> {
    try {
      return (await run(auth.findProfileById(profileId)))?.accountId ?? null;
    } catch {
      return null;
    }
  }

  async function inviteStanding(
    caller: { profileId: string },
    params: { handle: string; profileHandle: string },
    set: { status?: number | string },
  ): Promise<
    | { accountId: string; organisation: Organisation | null; target: Profile | null }
    | "unauthorized"
    | "limited"
  > {
    if (!(await requireRateLimit(caller.profileId, set))) return "limited";
    const [accountId, organisation, target] = await Promise.all([
      findAccountId(caller.profileId),
      resolveOrg(params.handle, set),
      resolveHandle(params.profileHandle, set),
    ]);
    if (accountId === null) {
      set.status = 401;
      return "unauthorized";
    }
    if (!(await allowedBy(rateLimiters.invite, accountId))) {
      set.status = 429;
      return "limited";
    }
    return { accountId, organisation, target };
  }

  async function sendInviteEmail(
    accountId: string,
    kind: "member" | "ownership",
    message: SendEmailInput,
  ): Promise<void> {
    await run(
      forkBackground(
        Effect.gen(function* () {
          const allowed = yield* Effect.promise(() =>
            allowedBy(rateLimiters.inviteEmail, accountId),
          );
          if (!allowed) {
            yield* Effect.sync(() => metricOrgInviteEmailSkipped(kind));
            return yield* Effect.logInfo("organisation invite email skipped", { kind });
          }
          const email = yield* EmailService;
          yield* email.send(message);
        }).pipe(
          Effect.catch(() =>
            Effect.logWarning("organisation invite notice not sent", {
              template: message.template,
            }),
          ),
        ),
      ),
    );
  }

  async function resolveHandle(
    handle: string,
    set: { status?: number | string },
  ): Promise<Profile | null> {
    try {
      const profile = await run(auth.findProfileByHandle(handle));
      if (!profile) {
        set.status = 404;
        return null;
      }
      return profile;
    } catch {
      set.status = 500;
      return null;
    }
  }

  async function resolveOrg(
    handle: string,
    set: { status?: number | string },
  ): Promise<Organisation | null> {
    try {
      const organisation = await run(org.getOrganisationByHandle(handle));
      if (!organisation) {
        set.status = 404;
        return null;
      }
      return organisation;
    } catch {
      set.status = 500;
      return null;
    }
  }

  return new Elysia({ prefix: "/organisations" })
    .post(
      "/",
      {
        body: t.Object({
          handle: t.String({ minLength: 1, maxLength: 30, pattern: "^[a-z0-9_]+$" }),
          name: t.String({ minLength: 1, maxLength: 100 }),
          description: t.Optional(t.String({ maxLength: 500 })),
        }),
        response: {
          201: t.Object({ ok: t.Boolean(), organisation: organisationSummary }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "createOrganisation", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        try {
          const organisation = await run(
            org.createOrganisation(caller.profileId, body.handle, body.name, body.description),
          );
          set.status = 201;
          return { ok: true, organisation: orgProjection(organisation) };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/",
      {
        query: PaginationQuery,
        response: {
          200: t.Object({
            organisations: t.Array(organisationSummary),
            invites: t.Array(organisationPendingInvite, {
              description:
                "The caller's live invites and ownership offers, newest first, at most 50; on the first page only, empty on later ones.",
            }),
          }),
          401: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listMyOrganisations", security: [{ bearerAuth: [] }] },
      },
      async ({ query, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };

        try {
          const page = parsePagination(query);
          const [list, invites] = await Promise.all([
            run(org.listProfileOrganisations(caller.profileId, page)),
            (page.offset ?? 0) === 0 ? run(org.listMyInvites(caller.profileId)) : [],
          ]);
          return {
            organisations: list.map(orgProjection),
            invites: invites.map(myInviteProjection),
          };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/:handle",
      {
        params: HandleParam,
        response: {
          200: t.Object({
            organisation: organisationSummary,
            caller: t.Union([organisationCaller, t.Null()]),
            offer: t.Optional(organisationInviteListing),
          }),
          401: errorResponse,
          404: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getOrganisation", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };

        const organisation = await resolveOrg(params.handle, set);
        if (!organisation) return { error: "Organisation not found" };

        const owner = organisation.ownerId === caller.profileId;
        const unread = (message: string) =>
          Effect.catchCause((cause: Cause.Cause<unknown>) =>
            Effect.logError(message, safeErrorSummary(Cause.squash(cause))).pipe(Effect.as(null)),
          );
        const [role, offer] = await Promise.all([
          run(
            org
              .getMemberRole(organisation.id, caller.profileId)
              .pipe(unread("organisation caller standing not read")),
          ),
          owner
            ? run(org.standingOffer(organisation.id).pipe(unread("organisation offer not read")))
            : null,
        ]);
        const read = {
          organisation: orgProjection(organisation),
          caller: role ? { role, owner } : null,
        };
        if (!offer) return read;
        return { ...read, offer: inviteListingProjection(offer) };
      },
    )
    .patch(
      "/:handle",
      {
        params: HandleParam,
        body: t.Object({
          name: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
          description: t.Optional(t.String({ maxLength: 500 })),
        }),
        response: {
          200: t.Object({ ok: t.Boolean(), organisation: organisationSummary }),
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "updateOrganisation", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const organisation = await resolveOrg(params.handle, set);
        if (!organisation) return { error: "Organisation not found" };

        try {
          const updated = await run(
            org.updateOrganisation(organisation.id, caller.profileId, body),
          );
          return { ok: true, organisation: orgProjection(updated) };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .delete(
      "/:handle",
      {
        params: HandleParam,
        response: {
          200: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "deleteOrganisation", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const organisation = await resolveOrg(params.handle, set);
        if (!organisation) return { error: "Organisation not found" };

        try {
          await run(
            org
              .deleteOrganisation(organisation.id, caller.profileId)
              .pipe(
                Effect.andThen(
                  forkBackground(drainOrganisationBilling(billing, { only: organisation.id })),
                ),
              ),
          );
          return { ok: true };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/:handle/decline-ownership",
      {
        params: HandleParam,
        response: {
          200: t.Object({ declineUntil: t.String({ format: "date-time" }) }),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          500: errorResponse,
        },
        detail: {
          operationId: "getOrganisationDeclineOwnership",
          security: [{ bearerAuth: [] }],
        },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };

        try {
          const status = await run(org.declineOwnershipStatus(params.handle, caller.profileId));
          if (status.outcome === "not_found") {
            set.status = 404;
            return { error: "Organisation not found" };
          }
          if (status.outcome === "not_owner") {
            set.status = 403;
            return { error: "not_owner" };
          }
          if (status.outcome === "not_declinable") {
            set.status = 409;
            return { error: "not_declinable" };
          }
          return {
            declineUntil: fromEpochSeconds(status.declineUntil).toString({
              smallestUnit: "millisecond",
            }),
          };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .post(
      "/:handle/decline-ownership",
      {
        params: HandleParam,
        response: {
          200: t.Object({ outcome: t.Union([t.Literal("passed"), t.Literal("deleted")]) }),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "declineOrganisationOwnership", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        try {
          const result = await run(org.declineOwnership(params.handle, caller.profileId));
          if (result.outcome === "not_found") {
            set.status = 404;
            return { error: "Organisation not found" };
          }
          if (result.outcome === "not_owner") {
            set.status = 403;
            return { error: "not_owner" };
          }
          if (result.outcome === "not_declinable") {
            set.status = 409;
            return { error: "not_declinable" };
          }
          if (result.outcome === "deleted") {
            await run(forkBackground(drainOrganisationBilling(billing, { only: result.orgId })));
          }
          if (result.outcome === "passed" && result.newOwnerEmail !== null) {
            const to = result.newOwnerEmail;
            await run(
              forkBackground(
                Effect.gen(function* () {
                  const email = yield* EmailService;
                  yield* email.send({
                    template: "organisation-ownership-received",
                    to,
                    data: {
                      instanceName: authConfig.instanceName,
                      organisationHandle: result.handle,
                      declineUrl: `${appUrl}/organisations/${encodeURIComponent(result.handle)}?decline=1`,
                      declineUntil: result.declineUntil,
                      cause: "owner_declined",
                    },
                  });
                }).pipe(
                  Effect.catch(() =>
                    Effect.logWarning("organisation ownership notice not sent", {
                      template: "organisation-ownership-received",
                    }),
                  ),
                ),
              ),
            );
          }
          return { outcome: result.outcome };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .post(
      "/:handle/invites/:profileHandle",
      {
        params: MemberHandleParams,
        body: t.Object({
          role: t.Union([t.Literal("admin"), t.Literal("member")]),
        }),
        response: {
          201: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "inviteOrganisationMember", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        const standing = await inviteStanding(caller, params, set);
        if (standing === "unauthorized") return { error: "Unauthorized" };
        if (standing === "limited") return { error: "Too many requests" };
        const { accountId, organisation, target } = standing;
        if (!organisation) return { error: "Organisation not found" };
        if (!target) return { error: "Profile not found" };

        try {
          const sent = await run(
            org.inviteMember(organisation.id, caller.profileId, target.id, body.role),
          );
          await sendInviteEmail(accountId, "member", {
            template: "organisation-invite",
            to: sent.inviteeEmail,
            data: {
              instanceName: authConfig.instanceName,
              organisationHandle: sent.organisationHandle,
              invitedHandle: sent.inviteeHandle,
              inviterHandle: sent.inviterHandle,
              role: sent.role,
              joinUrl: `${appUrl}/organisations`,
              expiresAt: sent.expiresAt,
            },
          });
          set.status = 201;
          return { ok: true };
        } catch (e) {
          if (safeError(e) === "Target profile not found") {
            set.status = 404;
            return { error: "Profile not found" };
          }
          if (safeError(e) === "Organisation not found") {
            set.status = 404;
            return { error: "Organisation not found" };
          }
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/:handle/invites",
      {
        params: HandleParam,
        query: PaginationQuery,
        response: {
          200: t.Object({ invites: t.Array(organisationInviteListing) }),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listOrganisationInvites", security: [{ bearerAuth: [] }] },
      },
      async ({ params, query, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };

        const organisation = await resolveOrg(params.handle, set);
        if (!organisation) return { error: "Organisation not found" };

        try {
          const list = await run(
            org.listOrgInvites(organisation.id, caller.profileId, parsePagination(query)),
          );
          if (list === null) {
            set.status = 403;
            return { error: "Forbidden" };
          }
          return { invites: list.map(inviteListingProjection) };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .delete(
      "/:handle/invites/:profileHandle",
      {
        params: MemberHandleParams,
        response: {
          200: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "withdrawOrganisationInvite", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const [organisation, target] = await Promise.all([
          resolveOrg(params.handle, set),
          resolveHandle(params.profileHandle, set),
        ]);
        if (!organisation) return { error: "Organisation not found" };
        if (!target) return { error: "Profile not found" };

        try {
          await run(org.withdrawInvite(organisation.id, caller.profileId, target.id));
          return { ok: true };
        } catch (e) {
          set.status = safeError(e) === "Invite not found" ? 404 : 400;
          return { error: safeError(e) };
        }
      },
    )
    .post(
      "/:handle/invite-accept",
      {
        params: HandleParam,
        response: {
          200: t.Object({
            ok: t.Boolean(),
            kind: t.Union([t.Literal("member"), t.Literal("ownership")]),
          }),
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "acceptOrganisationInvite", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const organisation = await resolveOrg(params.handle, set);
        if (!organisation) return { error: "Invite not found" };

        try {
          const accepted = await run(org.acceptInvite(organisation.id, caller.profileId));
          return { ok: true, kind: accepted.kind };
        } catch (e) {
          set.status = safeError(e) === "Invite not found" ? 404 : 500;
          return { error: safeError(e) };
        }
      },
    )
    .post(
      "/:handle/invite-decline",
      {
        params: HandleParam,
        response: {
          200: okResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "declineOrganisationInvite", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const organisation = await resolveOrg(params.handle, set);
        if (!organisation) return { error: "Invite not found" };

        try {
          await run(org.declineInvite(organisation.id, caller.profileId));
          return { ok: true };
        } catch (e) {
          set.status = safeError(e) === "Invite not found" ? 404 : 500;
          return { error: safeError(e) };
        }
      },
    )
    .post(
      "/:handle/leave",
      {
        params: HandleParam,
        response: {
          200: okResponse,
          401: errorResponse,
          404: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "leaveOrganisation", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const organisation = await resolveOrg(params.handle, set);
        if (!organisation) return { error: "Organisation not found" };

        try {
          await run(org.leaveOrganisation(organisation.id, caller.profileId));
          return { ok: true };
        } catch (e) {
          const message = safeError(e);
          if (message === "The owner cannot leave") {
            set.status = 409;
            return { error: "owner_cannot_leave" };
          }
          set.status =
            message === "Member not found" || message === "Organisation not found" ? 404 : 500;
          return { error: message };
        }
      },
    )
    .post(
      "/:handle/ownership-offer/:profileHandle",
      {
        params: MemberHandleParams,
        response: {
          201: t.Object({ ok: t.Boolean(), offer: organisationInviteListing }),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "offerOrganisationOwnership", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        const standing = await inviteStanding(caller, params, set);
        if (standing === "unauthorized") return { error: "Unauthorized" };
        if (standing === "limited") return { error: "Too many requests" };
        const { accountId, organisation, target } = standing;
        if (!organisation) return { error: "Organisation not found" };
        if (!target) {
          set.status = 404;
          return { error: "Member not found" };
        }

        try {
          const offer = await run(org.offerOwnership(organisation.id, caller.profileId, target.id));
          if (offer.outcome === "not_owner") {
            set.status = 403;
            return { error: "not_owner" };
          }
          if (offer.outcome === "offer_pending") {
            set.status = 409;
            return { error: "offer_pending" };
          }
          await sendInviteEmail(accountId, "ownership", {
            template: "organisation-ownership-offer",
            to: offer.recipientEmail,
            data: {
              instanceName: authConfig.instanceName,
              organisationHandle: offer.organisationHandle,
              offeredHandle: offer.recipientHandle,
              ownerHandle: offer.ownerHandle,
              acceptUrl: `${appUrl}/organisations`,
              expiresAt: offer.expiresAt,
            },
          });
          set.status = 201;
          return {
            ok: true,
            offer: inviteListingProjection({
              kind: "ownership",
              role: "admin",
              expiresAt: offer.expiresAt,
              createdAt: offer.createdAt,
              invitee: { handle: offer.recipientHandle, displayName: offer.recipientDisplayName },
              inviterHandle: offer.ownerHandle,
            }),
          };
        } catch (e) {
          const message = safeError(e);
          set.status =
            message === "Member not found" || message === "Organisation not found" ? 404 : 500;
          return { error: message };
        }
      },
    )
    .delete(
      "/:handle/members/:profileHandle",
      {
        params: MemberHandleParams,
        response: {
          200: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "removeOrganisationMember", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const [organisation, target] = await Promise.all([
          resolveOrg(params.handle, set),
          resolveHandle(params.profileHandle, set),
        ]);
        if (!organisation) return { error: "Organisation not found" };
        if (!target) return { error: "Profile not found" };

        try {
          await run(org.removeMember(organisation.id, caller.profileId, target.id));
          return { ok: true };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .patch(
      "/:handle/members/:profileHandle",
      {
        params: MemberHandleParams,
        body: t.Object({
          role: t.Union([t.Literal("admin"), t.Literal("member")]),
        }),
        response: {
          200: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "updateOrganisationMemberRole", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const [organisation, target] = await Promise.all([
          resolveOrg(params.handle, set),
          resolveHandle(params.profileHandle, set),
        ]);
        if (!organisation) return { error: "Organisation not found" };
        if (!target) return { error: "Profile not found" };

        try {
          await run(org.updateMemberRole(organisation.id, caller.profileId, target.id, body.role));
          return { ok: true };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/:handle/members",
      {
        params: HandleParam,
        query: PaginationQuery,
        response: {
          200: t.Object({ members: t.Array(organisationMemberSummary) }),
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listOrganisationMembers", security: [{ bearerAuth: [] }] },
      },
      async ({ params, query, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };

        const organisation = await resolveOrg(params.handle, set);
        if (!organisation) return { error: "Organisation not found" };

        try {
          const callerRole = await run(org.getMemberRole(organisation.id, caller.profileId));
          if (!callerRole) {
            set.status = 403;
            return { error: "Forbidden" };
          }

          const list = await run(org.listMembers(organisation.id, parsePagination(query)));
          return {
            members: list.map((m) =>
              Object.assign({}, profileProjection(m.profile), {
                role: m.role,
                joinedAt: m.joinedAt.toISOString(),
              }),
            ),
          };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    );
}
