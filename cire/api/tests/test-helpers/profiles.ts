import type { OsnProfileDisplayResolver } from "../../src/services/osn-bridge";

/** osn-api's profile lookup where every id asked about is somebody's. */
export const everyoneHasAProfile: OsnProfileDisplayResolver = async (profileIds) =>
  new Map(profileIds.map((id) => [id, { handle: id, displayName: null, avatarUrl: null }]));
