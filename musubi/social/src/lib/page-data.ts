import { graphClient, orgClient, recommendationClient } from "./api";
import { connectionsClient } from "./authClients";
import { appRowKinds } from "./connected-apps";
import { pageQuery } from "./page-cache";
import { PAGE_DATA } from "./page-names";

/** Connections → All. */
export const connectionsList = pageQuery(
  PAGE_DATA.connections,
  () => graphClient.listConnections(),
  (value) => value.connections.length,
);

/** Connections → Pending: requests waiting on this profile. */
export const pendingRequests = pageQuery(
  PAGE_DATA.pendingRequests,
  () => graphClient.listPendingRequests(),
  (value) => value.pending.length,
);

/** Connections → Sent. */
export const sentRequests = pageQuery(
  PAGE_DATA.sentRequests,
  () => graphClient.listSentRequests(),
  (value) => value.sent.length,
);

/** Connections → Blocked. */
export const blockedProfiles = pageQuery(
  PAGE_DATA.blockedProfiles,
  () => graphClient.listBlocks(),
  (value) => value.blocks.length,
);

/** Discover's suggestions. */
export const suggestions = pageQuery(
  PAGE_DATA.suggestions,
  () => recommendationClient.suggestConnections({ limit: 20 }),
  (value) => value.suggestions.length,
);

/**
 * The organisations this profile belongs to, and the invites and ownership
 * offers waiting on it. The placeholder count is the organisations' alone:
 * the invites draw above them, in a section of their own.
 */
export const myOrganisations = pageQuery(
  PAGE_DATA.myOrganisations,
  () => orgClient.listMyOrgs(),
  (value) => value.organisations.length,
);

/**
 * One organisation, by handle, with the reader's own standing in it (`caller`,
 * null for someone not in it), which decides the actions its page offers, and
 * for its owner the standing ownership offer (`offer`), while one stands.
 */
export const organisationDetail = pageQuery(
  PAGE_DATA.organisation,
  (handle: string) => orgClient.getOrg(handle),
  () => 1,
);

/** One organisation's roster, by handle; refused (403) to anyone not in it. */
export const organisationMembers = pageQuery(
  PAGE_DATA.organisationMembers,
  (handle: string) => orgClient.listMembers(handle),
  (value) => value.members.length,
);

/**
 * Settings → Connected apps. `AppRowsLoading` names it too, for the
 * placeholder `SettingsPage` draws while the section's code loads. A row with
 * its app's removal link, or with its profile's handle, is taller, so the
 * cache keeps each row's kind.
 */
export const connectedApps = pageQuery(
  PAGE_DATA.connectedApps,
  async () => (await connectionsClient.list()).connections,
  (value) => value.length,
  appRowKinds,
);
