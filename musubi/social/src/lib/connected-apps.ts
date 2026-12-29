import type { OidcConnection, PublicProfile } from "@osn/client";

import { followableLink } from "./account-deletion";

/**
 * A Settings → Connected apps row's kind, which sets its placeholder's
 * height: `link` when the row draws its app's removal link on a line of its
 * own, and `plain` when it does not.
 */
export type AppRowKind = "plain" | "link";

/** One profile's apps: `profile` is null for apps whose profile is not known. */
export interface AppGroup {
  /** The profile's id, or `other` for the group with none. */
  readonly key: string;
  readonly profile: PublicProfile | null;
  readonly apps: readonly OidcConnection[];
}

/** The key of the group an app of `profileId` is in. */
export function appGroupKey(profileId: string, profiles: readonly PublicProfile[] | null): string {
  return profiles?.some((profile) => profile.id === profileId) ? profileId : "other";
}

/**
 * The apps of an account by the profile each is on for: a group per profile,
 * in the account's order, with its apps or none, then one for the apps whose
 * profile `profiles` does not hold. `profiles` is null when its list failed to
 * load, so every app is in that last group.
 */
export function groupApps(
  apps: readonly OidcConnection[],
  profiles: readonly PublicProfile[] | null,
): AppGroup[] {
  const inGroup = (key: string) =>
    apps.filter((app) => appGroupKey(app.profileId, profiles) === key);
  const groups: AppGroup[] = (profiles ?? []).map((profile) => ({
    key: profile.id,
    profile,
    apps: inGroup(profile.id),
  }));
  const others = inGroup("other");
  if (others.length > 0) groups.push({ key: "other", profile: null, apps: others });
  return groups;
}

/**
 * Whether the groups say whose they are: when there is more than one, or when
 * one holds the apps of several profiles. An account with one profile's apps
 * alone never gains a heading.
 */
export function groupsAreNamed(groups: readonly AppGroup[]): boolean {
  return groups.length > 1 || new Set(groups[0]?.apps.map((app) => app.profileId)).size > 1;
}

/**
 * Where a Connected apps row's "Remove my data from <app>" link goes, or null
 * for no link: the app sent its own screen for removing a person's data, at an
 * address the page follows (`followableLink`), and has a name the link can say.
 */
export function removalLink(
  app: Pick<OidcConnection, "clientName" | "manageDataUrl">,
): string | null {
  return app.clientName === null ? null : followableLink(app.manageDataUrl);
}

/** The kind of row each of `apps` draws, in order, for the page cache to keep for its placeholders. */
export function appRowKinds(
  apps: readonly Pick<OidcConnection, "clientName" | "manageDataUrl">[],
): AppRowKind[] {
  return apps.map((app) => (removalLink(app) === null ? "plain" : "link"));
}
