import { Effect } from "effect";

import type { createOrganisationService } from "../../src/services/organisation";

type Invites = Pick<ReturnType<typeof createOrganisationService>, "inviteMember" | "acceptInvite">;

/**
 * Makes `profileId` a member of `orgId` with `role` the one way the service
 * allows: `inviterId` invites it, then it accepts. For setup in a test that is
 * not about invites; `inviterId` must be an admin, and the owner for `admin`.
 */
export const joinOrg = (
  orgs: Invites,
  orgId: string,
  inviterId: string,
  profileId: string,
  role: "admin" | "member",
) =>
  orgs
    .inviteMember(orgId, inviterId, profileId, role)
    .pipe(Effect.andThen(orgs.acceptInvite(orgId, profileId)), Effect.asVoid);
