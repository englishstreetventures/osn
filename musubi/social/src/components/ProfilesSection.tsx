import { useAuth } from "@osn/client/solid";
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Chip } from "@shared/ui/ui/chip";
import { createMemo, For, Show } from "solid-js";

import { openCreateProfile } from "../lib/create-profile";
import { profileCapLine, useProfileCapReached } from "../lib/profile-cap";
import { getTokenClaims } from "../lib/utils";
import { ProfileAvatar } from "./Avatars";
import { ResponsiveSkeleton } from "./ResponsiveSkeleton";

/**
 * Settings → Profile's list of the account's profiles: each in a row, the
 * account's main one marked "Main profile" and the one in use "Active"; then
 * "Add a profile", which opens the create-profile sheet, or, for an account at
 * the cap osn-api sent with its list, a line saying it has reached its limit
 * (DESIGN.md §Layout, Settings' profiles).
 *
 * The profile in use is the provider's active profile, or until that lands
 * the one the access token names. With neither known no row says "Active", and
 * with no main profile named in the list no row says "Main profile".
 *
 * A row that carries both tags stacks them below `md`, where side by side they
 * would leave the name no room. While the list has not landed, one row's
 * placeholder stands for the profile in use at that row's height, both tags
 * on it, so "Add a profile" does not move when an account's one row arrives.
 */
export function ProfilesSection() {
  const { session, profiles, activeProfileId, mainProfileId } = useAuth();
  const all = () => profiles() ?? [];
  const capReached = useProfileCapReached();
  const loading = () => profiles() === undefined;
  const inUse = createMemo(
    () => activeProfileId() ?? getTokenClaims(session()?.accessToken ?? null).profileId,
  );

  return (
    <section aria-labelledby="settings-profiles" class="border-t pt-4">
      <h3 id="settings-profiles" class="text-foreground text-title font-medium">
        Profiles
      </h3>
      <p class="text-muted-foreground text-body mt-1 mb-3">
        Each profile has its own handle, connections and organisations. Switch between them from the
        account menu.
      </p>
      <ul class="flex flex-col gap-2" aria-busy={loading() ? "true" : undefined}>
        <Show when={loading()}>
          <li>
            <ResponsiveSkeleton standsFor="row" height={17.5} phoneHeight={20.5} />
          </li>
        </Show>
        <For each={all()}>
          {(profile) => (
            <li>
              <Card radius="md" padding="sm" class="flex items-center gap-3">
                <ProfileAvatar profile={profile} class="size-9" decorative />
                <div class="min-w-0 flex-1">
                  <p class="text-foreground text-title truncate font-medium">
                    {profile.displayName || `@${profile.handle}`}
                  </p>
                  <Show when={profile.displayName}>
                    <p class="text-muted-foreground text-meta truncate">@{profile.handle}</p>
                  </Show>
                </div>
                <div class="flex shrink-0 items-end gap-1 empty:hidden max-md:flex-col">
                  <Show when={profile.id === mainProfileId()}>
                    <Chip variant="outline" treatment="tag" class="shrink-0">
                      Main profile
                    </Chip>
                  </Show>
                  <Show when={profile.id === inUse()}>
                    <Chip variant="outline" treatment="tag" class="shrink-0">
                      Active
                    </Chip>
                  </Show>
                </div>
              </Card>
            </li>
          )}
        </For>
      </ul>
      <Show
        when={capReached() !== null}
        fallback={
          <Button
            variant="secondary"
            size="sm"
            class="mt-3 max-md:h-10"
            onClick={() => void openCreateProfile()}
          >
            Add a profile
          </Button>
        }
      >
        <p class="text-muted-foreground text-body mt-3">{profileCapLine(capReached()!)}</p>
      </Show>
    </section>
  );
}
