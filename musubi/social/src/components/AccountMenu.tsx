import { useAuth } from "@osn/client/solid";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import { createMemo, For, type JSX, Show } from "solid-js";

import { openCreateProfile, preloadCreateProfile } from "../lib/create-profile";
import { profileCapLine, useProfileCapReached } from "../lib/profile-cap";
import { switching, switchToProfile } from "../lib/profile-switch";
import { signOut } from "../lib/sign-out";
import { getTokenClaims } from "../lib/utils";
import { ProfileAvatar } from "./Avatars";

/**
 * The signed-in account menu, shared by the desktop rail and the mobile top
 * bar: who is signed in, the account's profiles to switch between, a row to
 * add one, and Sign out, which says how it went in one toast (`lib/sign-out.ts`).
 * The caller supplies the trigger's content and styling; the menu itself is
 * identical in both shells.
 *
 * The profiles are the switcher: one `menuitemradio` row each, the active one
 * checked, and choosing another switches to it and closes the menu. The rows
 * follow the active profile, so a row is checked only once its switch has
 * landed; while one runs every row is disabled, in this menu and the other
 * shell's. A single profile is not a choice, so an account with one shows no
 * rows.
 *
 * "Add a profile" opens the create-profile sheet once the menu has closed and
 * handed focus back to its trigger, so the sheet gives focus back there when
 * it closes. The sheet's chunk is fetched as the menu opens. An account at
 * the cap osn-api sent with its list has no such row: in its place, a row
 * that cannot be chosen says it has reached its limit (`lib/profile-cap.ts`).
 */
export function AccountMenu(props: {
  triggerClass?: string;
  /**
   * The trigger's name, for a trigger whose content says nothing (the top
   * bar's avatar). A trigger that shows the name and handle needs none.
   */
  triggerLabel?: string;
  children: JSX.Element;
}) {
  const { session, logout, profiles, activeProfileId, switchProfile } = useAuth();
  const claims = createMemo(() => getTokenClaims(session()?.accessToken ?? null));
  const all = () => profiles() ?? [];
  const capReached = useProfileCapReached();

  // Set by "Add a profile", read as the menu closes: the close hook runs for
  // every way out, and only this one opens the sheet.
  let addOnClose = false;

  function choose(id: string) {
    const profile = all().find((p) => p.id === id);
    if (profile) void switchToProfile(switchProfile, profile);
  }

  return (
    <DropdownMenu
      onOpenChange={(isOpen) => {
        if (isOpen) preloadCreateProfile();
      }}
    >
      <DropdownMenuTrigger
        class={props.triggerClass}
        aria-label={props.triggerLabel}
        data-account-menu=""
      >
        {props.children}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        class="w-60"
        onCloseAutoFocus={() => {
          if (!addOnClose) return;
          addOnClose = false;
          // Kobalte gives the trigger focus once this returns; the sheet opens
          // after it, so the trigger is what it gives focus back to.
          setTimeout(() => void openCreateProfile(), 0);
        }}
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel tone="identity">@{claims().handle ?? "…"}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <Show when={all().length > 1}>
          <DropdownMenuSeparator />
          {/* Controlled by the active profile, never `undefined`: an
              uncontrolled group would check the chosen row before its switch
              has landed. */}
          <DropdownMenuRadioGroup value={activeProfileId() ?? ""} onChange={choose}>
            <For each={all()}>
              {(profile) => (
                <DropdownMenuRadioItem value={profile.id} disabled={switching()} closeOnSelect>
                  {/* The gap is the wrapper's: the avatar's class is its size alone. */}
                  <span class="mr-2.5 inline-flex shrink-0">
                    <ProfileAvatar profile={profile} class="size-5" letters={1} decorative />
                  </span>
                  <span class="min-w-0 flex-1 truncate">
                    {profile.displayName || `@${profile.handle}`}
                    <Show when={profile.displayName}>
                      <span class="text-muted-foreground ml-1.5">@{profile.handle}</span>
                    </Show>
                  </span>
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </Show>
        <Show when={all().length <= 1}>
          <DropdownMenuSeparator />
        </Show>
        <Show
          when={capReached() !== null}
          fallback={
            <DropdownMenuItem
              onSelect={() => {
                addOnClose = true;
              }}
            >
              {/* A 20px box, as the profile rows' avatars, so the words line
                  up with their names. */}
              <span class="text-subtle mr-2.5 inline-flex size-5 shrink-0 items-center justify-center">
                <PlusIcon />
              </span>
              Add a profile
            </DropdownMenuItem>
          }
        >
          {/* In the add row's place, a row that cannot be chosen says why
              there is no add (DESIGN.md §Layout, The account menu). */}
          <DropdownMenuItem disabled>{profileCapLine(capReached()!)}</DropdownMenuItem>
        </Show>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut(logout)}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A plus, 14px, in the resting icon's ink (DESIGN.md §Icons). */
function PlusIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="h-3.5 w-3.5"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
