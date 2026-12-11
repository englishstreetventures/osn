import { OsnApiError } from "./api-error";
import { createAuthFetchers, qs } from "./auth-fetch";
import type { AuthFetch } from "./runtime";

export interface OrgClientConfig {
  /** OSN issuer base URL, e.g. http://localhost:4000 */
  issuerUrl: string;
  /** The page runtime's `authFetch` (`createOsnAuthRuntime`). */
  authFetch: AuthFetch;
}

/**
 * An organisation as every organisation route answers with it. No id: the
 * routes address an organisation by its handle.
 */
export interface OrgSummary {
  handle: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * One row of an organisation's roster. No profile id and no avatar: the routes
 * address a member by handle, and the roster carries nothing more.
 */
export interface OrgMember {
  handle: string;
  displayName: string | null;
  role: "admin" | "member";
  joinedAt: string;
}

/**
 * The caller's own standing in an organisation, as `getOrg` answers it, or
 * `null` for someone not in it. An admin may edit it and remove a member; the
 * owner, always an admin, may also delete it and remove an admin.
 */
export interface OrgCaller {
  role: "admin" | "member";
  owner: boolean;
}

/**
 * A live invite or ownership offer to the signed-in profile, as `listMyOrgs`
 * carries it on its first page. An `ownership` offer always has the `admin`
 * role; `expiresAt` is an ISO date-time.
 */
export interface OrgPendingInvite {
  kind: "member" | "ownership";
  role: "admin" | "member";
  expiresAt: string;
  organisation: { handle: string; name: string; avatarUrl: string | null };
  inviter: { handle: string; displayName: string | null };
}

/**
 * A live invite or ownership offer of an organisation, as its admins list it
 * with `listInvites`; also the standing offer `getOrg` and `offerOwnership`
 * answer with.
 */
export interface OrgInvite {
  kind: "member" | "ownership";
  role: "admin" | "member";
  expiresAt: string;
  createdAt: string;
  invitee: { handle: string; displayName: string | null };
  inviterHandle: string;
}

export class OrgClientError extends OsnApiError {
  constructor(message: string, status: number, code?: string) {
    super(message, status, code);
    this.name = "OrgClientError";
  }
}

/**
 * Each method returns its route's success body as sent. An organisation is
 * addressed by its `handle`, a member by their profile's `profileHandle`.
 */
export interface OrgClient {
  /**
   * The caller's organisations, and on the first page (`offset` 0 or none)
   * the live invites and ownership offers to the caller; later pages carry an
   * empty `invites`.
   */
  listMyOrgs(options?: {
    limit?: number;
    offset?: number;
  }): Promise<{ organisations: OrgSummary[]; invites: OrgPendingInvite[] }>;
  /**
   * The organisation and the caller's standing in it, and for its owner alone
   * the standing ownership offer, while one stands.
   */
  getOrg(
    handle: string,
  ): Promise<{ organisation: OrgSummary; caller: OrgCaller | null; offer?: OrgInvite }>;
  createOrg(data: {
    handle: string;
    name: string;
    description?: string;
  }): Promise<{ ok: boolean; organisation: OrgSummary }>;
  updateOrg(
    handle: string,
    data: { name?: string; description?: string },
  ): Promise<{ ok: boolean; organisation: OrgSummary }>;
  deleteOrg(handle: string): Promise<void>;
  listMembers(
    handle: string,
    options?: { limit?: number; offset?: number },
  ): Promise<{ members: OrgMember[] }>;
  removeMember(handle: string, profileHandle: string): Promise<void>;
  updateMemberRole(handle: string, profileHandle: string, role: "admin" | "member"): Promise<void>;
  /**
   * Hands back an organisation the caller received by succession, within 30
   * days of receiving it: it passes to its next admin or member from another
   * account (`passed`), or is deleted when there is none (`deleted`); the
   * caller leaves it either way. Refused at 403 (`not_owner`) for anyone but
   * its owner, and at 409 (`not_declinable`) for an owner who created it or
   * received it more than 30 days ago.
   */
  declineOwnership(handle: string): Promise<{ outcome: "passed" | "deleted" }>;
  /**
   * Whether the caller may decline the organisation now, and until when (an
   * ISO date-time); it writes nothing. Refused as {@link declineOwnership}
   * would be: 403 (`not_owner`), 409 (`not_declinable`).
   */
  declineOwnershipStatus(handle: string): Promise<{ declineUntil: string }>;
  /**
   * Invites a profile to join with `role`; it joins only when it accepts. An
   * admin invites a member, only the owner an admin. A profile the caller
   * cannot invite answers 404 exactly as an unknown handle.
   */
  invite(handle: string, profileHandle: string, role: "admin" | "member"): Promise<void>;
  /** The organisation's live invites and offers; admins only (403 for others). */
  listInvites(
    handle: string,
    options?: { limit?: number; offset?: number },
  ): Promise<{ invites: OrgInvite[] }>;
  /** Withdraws the live invite or offer to a profile; 404 when there is none. */
  withdrawInvite(handle: string, profileHandle: string): Promise<void>;
  /**
   * Accepts the caller's live invite (joins with its role) or ownership offer
   * (becomes owner); 404 "Invite not found" when none stands.
   */
  acceptInvite(handle: string): Promise<{ ok: boolean; kind: "member" | "ownership" }>;
  /** Declines the caller's live invite or offer; 404 when none stands. */
  declineInvite(handle: string): Promise<void>;
  /** Leaves the organisation; refused at 409 (`owner_cannot_leave`) for its owner. */
  leave(handle: string): Promise<void>;
  /**
   * Offers the organisation to another member and answers with the offer
   * written; it moves only when they accept, and the caller stays an admin.
   * Refused at 403 (`not_owner`) for anyone but the owner and at 409
   * (`offer_pending`) when another offer was written at the same moment.
   */
  offerOwnership(handle: string, profileHandle: string): Promise<{ ok: boolean; offer: OrgInvite }>;
}

export function createOrgClient(config: OrgClientConfig): OrgClient {
  const base = `${config.issuerUrl.replace(/\/$/, "")}/organisations`;
  const { authGet, authPost, authPatch, authDeleteVoid } = createAuthFetchers(
    OrgClientError,
    config.authFetch,
  );
  const authDelete = authDeleteVoid;

  const org = (handle: string) => `${base}/${encodeURIComponent(handle)}`;
  const member = (handle: string, profileHandle: string) =>
    `${org(handle)}/members/${encodeURIComponent(profileHandle)}`;
  const invitee = (handle: string, profileHandle: string) =>
    `${org(handle)}/invites/${encodeURIComponent(profileHandle)}`;

  return {
    listMyOrgs: (options) =>
      authGet<{ organisations: OrgSummary[]; invites: OrgPendingInvite[] }>(
        `${base}${qs(options)}`,
      ),

    getOrg: (handle) =>
      authGet<{ organisation: OrgSummary; caller: OrgCaller | null; offer?: OrgInvite }>(
        org(handle),
      ),

    createOrg: (data) => authPost<{ ok: boolean; organisation: OrgSummary }>(base, data),

    updateOrg: (handle, data) =>
      authPatch<{ ok: boolean; organisation: OrgSummary }>(org(handle), data),

    deleteOrg: (handle) => authDelete(org(handle)),

    listMembers: (handle, options) =>
      authGet<{ members: OrgMember[] }>(`${org(handle)}/members${qs(options)}`),

    removeMember: (handle, profileHandle) => authDelete(member(handle, profileHandle)),

    updateMemberRole: (handle, profileHandle, role) =>
      authPatch(member(handle, profileHandle), { role }).then(() => undefined),

    declineOwnership: (handle) =>
      authPost<{ outcome: "passed" | "deleted" }>(`${org(handle)}/decline-ownership`),

    declineOwnershipStatus: (handle) =>
      authGet<{ declineUntil: string }>(`${org(handle)}/decline-ownership`),

    invite: (handle, profileHandle, role) =>
      authPost(invitee(handle, profileHandle), { role }).then(() => undefined),

    listInvites: (handle, options) =>
      authGet<{ invites: OrgInvite[] }>(`${org(handle)}/invites${qs(options)}`),

    withdrawInvite: (handle, profileHandle) => authDelete(invitee(handle, profileHandle)),

    acceptInvite: (handle) =>
      authPost<{ ok: boolean; kind: "member" | "ownership" }>(`${org(handle)}/invite-accept`),

    declineInvite: (handle) => authPost(`${org(handle)}/invite-decline`).then(() => undefined),

    leave: (handle) => authPost(`${org(handle)}/leave`).then(() => undefined),

    offerOwnership: (handle, profileHandle) =>
      authPost<{ ok: boolean; offer: OrgInvite }>(
        `${org(handle)}/ownership-offer/${encodeURIComponent(profileHandle)}`,
      ),
  };
}
