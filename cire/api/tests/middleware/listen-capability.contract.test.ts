import { describe, expect, it } from "bun:test";

import { ASSIGNABLE_ROLES as PORTAL_ROLES, surfacesFor } from "../../../host/src/lib/wedding-roles";
import type { WeddingRole } from "../../src/middleware/wedding-role";
import { decideCapability, LISTEN_CAPABILITY } from "../../src/middleware/wedding-role";

const API_ROLES = {
  owner: true,
  editor: true,
  viewer: true,
  helper: true,
} as const satisfies Record<WeddingRole, true>;

describe("the portal listens exactly where the API admits a subscribe", () => {
  it("knows the same roles as the API", () => {
    const portal: string[] = [...PORTAL_ROLES];
    expect(portal.toSorted()).toEqual(Object.keys(API_ROLES).toSorted());
  });

  for (const role of Object.keys(API_ROLES) as WeddingRole[]) {
    it(`agrees for ${role}`, () => {
      expect(surfacesFor(role).canListen).toBe(decideCapability(role, LISTEN_CAPABILITY).allowed);
    });
  }
});
