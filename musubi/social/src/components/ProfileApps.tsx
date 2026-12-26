import type { PublicProfile } from "@osn/client";
import { Chip } from "@shared/ui/ui/chip";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

import type { AppGroup } from "../lib/connected-apps";

/** The id of the heading `ProfileApps` draws for a group, by the group's key. */
export const appGroupHeadingId = (key: AppGroup["key"]) => `connected-apps-${key}`;

/**
 * One profile's apps in Settings → Connected apps, under a heading that says
 * whose they are (DESIGN.md §Links, Connected apps): the profile's name and
 * its whole handle, with the outline tag "Main profile" on the main one, or
 * "Another of your profiles" for apps whose profile is not known. "Your
 * profiles" takes its place when the account's list of profiles failed to
 * load, since the apps can then be several profiles'. `children` is the
 * group's rows, or the placeholder that holds their place, so the two stand
 * under the same heading.
 *
 * The heading takes focus when the row that held it is revoked, so it has a
 * `tabindex` and draws no focus mark, since Tab never reaches it.
 */
export function ProfileApps(props: {
  /** The group's key (`AppGroup`), which its heading's id is made from. */
  groupKey: AppGroup["key"];
  profile: Pick<PublicProfile, "handle" | "displayName"> | null;
  isMain: boolean;
  /** Whether the account's list of profiles failed to load. */
  isListMissing?: boolean;
  children: JSX.Element;
}) {
  const id = () => appGroupHeadingId(props.groupKey);
  return (
    <section aria-labelledby={id()} class="flex flex-col gap-3">
      <h3
        id={id()}
        tabindex="-1"
        class="flex min-h-5.5 min-w-0 flex-wrap items-center gap-x-2 focus:outline-none"
      >
        <Show
          when={props.profile}
          fallback={
            <span class="text-foreground text-title font-medium">
              {props.isListMissing ? "Your profiles" : "Another of your profiles"}
            </span>
          }
        >
          {(profile) => (
            <>
              <Show when={profile().displayName}>
                <span class="text-foreground text-title max-w-full truncate font-medium">
                  {profile().displayName}
                </span>{" "}
              </Show>
              <span
                class={
                  profile().displayName
                    ? "text-muted-foreground text-meta min-w-0 wrap-anywhere"
                    : "text-foreground text-title min-w-0 font-medium wrap-anywhere"
                }
              >
                @{profile().handle}
              </span>
            </>
          )}
        </Show>
        <Show when={props.isMain}>
          {" "}
          <Chip variant="outline" treatment="tag">
            Main profile
          </Chip>
        </Show>
      </h3>
      {props.children}
    </section>
  );
}
