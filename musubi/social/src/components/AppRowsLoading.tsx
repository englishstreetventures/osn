import { useAuth } from "@osn/client/solid";
import { For, Show } from "solid-js";

import type { AppRowKind } from "../lib/connected-apps";
import { placeholderRows, placeholderKinds } from "../lib/page-cache";
import { PAGE_DATA } from "../lib/page-names";
import { ProfileApps } from "./ProfileApps";
import { ResponsiveSkeleton } from "./ResponsiveSkeleton";

const HEIGHTS = {
  plain: { height: 17.5, phoneHeight: 18.5 },
  link: { height: 27.5, phoneHeight: 31.5 },
} as const satisfies Record<AppRowKind, { height: number; phoneHeight: number }>;

const isKind = (kind: string | undefined): kind is AppRowKind =>
  kind !== undefined && Object.hasOwn(HEIGHTS, kind);

/**
 * Settings → Connected apps' placeholder. For an account with one profile, or
 * while its profiles are not known, a block for each app row the list last
 * landed (one when nothing is known), each at its own row's height, spaced as
 * the list is: a row is 70px, and 74px below `md`, where Revoke takes the
 * touch height; one with its app's removal link under it is 110px, and 126px
 * below `md`. With several profiles, each one's heading over one plain block,
 * since the heads are known before the apps under them are.
 *
 * `ConnectedAppsSection` draws it while its list is first read, and
 * `SettingsPage` while the section's code loads; both read the profiles from
 * `useAuth` and the count and the kinds from the page cache here, so they draw
 * the same blocks. Its own module, so the page can draw it without loading the
 * section.
 */
export function AppRowsLoading() {
  const { profiles, mainProfileId } = useAuth();
  const kinds = placeholderKinds(PAGE_DATA.connectedApps) ?? [];
  const several = () => {
    const all = profiles();
    return all && all.length > 1 ? all : null;
  };
  return (
    <Show
      when={several()}
      fallback={
        <div class="flex flex-col gap-2">
          {Array.from({ length: placeholderRows(PAGE_DATA.connectedApps) }, (_, row) => {
            const kind = kinds[row];
            return (
              <ResponsiveSkeleton standsFor="row" {...HEIGHTS[isKind(kind) ? kind : "plain"]} />
            );
          })}
        </div>
      }
    >
      {(all) => (
        <div class="flex flex-col gap-6">
          <For each={all()}>
            {(profile) => (
              <ProfileApps
                groupKey={profile.id}
                profile={profile}
                isMain={profile.id === mainProfileId()}
              >
                <div>
                  <ResponsiveSkeleton standsFor="row" {...HEIGHTS.plain} />
                </div>
              </ProfileApps>
            )}
          </For>
        </div>
      )}
    </Show>
  );
}
