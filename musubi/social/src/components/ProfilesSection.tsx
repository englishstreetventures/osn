import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { DialogActions } from "@osn/auth-ui/DialogActions";
import { describeAuthError, type PublicProfile } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Chip } from "@shared/ui/ui/chip";
import { Dialog, DialogDescription } from "@shared/ui/ui/dialog";
import { Notice } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { createMemo, createSignal, For, Show } from "solid-js";

import { openCreateProfile } from "../lib/create-profile";
import { profileCapLine, useProfileCapReached } from "../lib/profile-cap";
import { switching } from "../lib/profile-switch";
import { getTokenClaims } from "../lib/utils";
import { ProfileAvatar } from "./Avatars";
import { ResponsiveDialogContent } from "./ResponsiveDialogContent";

/**
 * Settings → Profile's list of the account's profiles: each in a row, the one
 * in use marked "Active", every other one with Delete; then "Add a profile",
 * which opens the create-profile sheet, or, for an account at the cap osn-api
 * sent with its list, a line saying it has reached its limit (DESIGN.md
 * §Layout, Settings' profiles).
 *
 * The profile in use is the provider's active profile, or until that lands
 * the one the access token names. With neither known, no row offers Delete:
 * deleting the profile in use would move the session to another one behind
 * the reader's back, so its row never offers it, as the current device's
 * session row offers no Revoke.
 *
 * While the list has not landed, one row's placeholder stands for the profile
 * in use, at that row's height, so "Add a profile" does not move when the
 * rows arrive.
 *
 * Delete asks first, in the app's sheet; osn-api asks for no step-up to
 * delete a profile. It is held while a profile switch runs, which could be
 * switching to the very profile, and the sheet's own "Delete profile" asks
 * the same again as it is pressed, since the profile in use can change while
 * the sheet is open (a switch in another tab). The sheet keeps the profile it
 * names while it closes, so its title never empties as it leaves. Deleting refetches the session, which starts
 * a new page-cache scope (`page-cache.ts`): every cached page reads again, so
 * no list keeps a connection to the profile that went. A refusal keeps the
 * sheet open and says why above its buttons, the copy map's sentence after
 * the lead; each press clears the line first, and so does opening the sheet.
 * osn-api answers a `400` for a profile that owns an organisation and for one
 * already gone, so a `400` also lists the profiles again, and a profile
 * deleted elsewhere leaves.
 */
export function ProfilesSection() {
  const { session, profiles, activeProfileId, deleteProfile, refetchProfiles } = useAuth();
  const all = () => profiles() ?? [];
  const capReached = useProfileCapReached();
  // `undefined` until the first list lands; `null` when it failed, which the
  // shell's notice says.
  const loading = () => profiles() === undefined;
  const inUse = createMemo(
    () => activeProfileId() ?? getTokenClaims(session()?.accessToken ?? null).profileId,
  );
  const mayDelete = (profile: PublicProfile) =>
    all().length > 1 && inUse() !== null && profile.id !== inUse();

  const [target, setTarget] = createSignal<PublicProfile | null>(null);
  const [confirming, setConfirming] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);

  function askToDelete(profile: PublicProfile) {
    setFailure(null);
    setTarget(profile);
    setConfirming(true);
  }

  async function confirmDelete() {
    const profile = target();
    if (!profile || deleting()) return;
    if (switching() || !mayDelete(profile)) {
      setConfirming(false);
      return;
    }
    setFailure(null);
    setDeleting(true);
    try {
      await deleteProfile(profile.id);
      setConfirming(false);
      toast.success(`Deleted @${profile.handle}`);
    } catch (err) {
      setFailure(`Couldn't delete @${profile.handle}. ${describeAuthError(err)}`);
      if (statusOf(err) === 400) void refetchProfiles();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section aria-labelledby="settings-profiles" class="border-t pt-4">
      <h3 id="settings-profiles" class="text-foreground text-title font-medium">
        Profiles
      </h3>
      <p class="text-muted-foreground text-body mt-1 mb-3">
        Each profile has its own handle, connections and organisations. Switch between them from the
        account menu.
      </p>
      <ul class="flex flex-col gap-2" aria-busy={loading() || undefined}>
        <Show when={loading()}>
          {/* The profile in use's row: no Delete, so one height at every width. */}
          <li>
            <Skeleton standsFor="row" height={17.5} />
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
                <Show when={profile.id === inUse()}>
                  <Chip variant="outline" treatment="tag" class="shrink-0">
                    Active
                  </Chip>
                </Show>
                <Show when={mayDelete(profile)}>
                  <Button
                    variant="ghostDanger"
                    size="sm"
                    class="h-7 shrink-0 max-md:h-10"
                    aria-label={`Delete @${profile.handle}`}
                    disabled={switching()}
                    onClick={() => askToDelete(profile)}
                  >
                    Delete
                  </Button>
                </Show>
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
        {/* The section's own intro line, in the secondary ink. */}
        <p class="text-muted-foreground text-body mt-3">{profileCapLine(capReached()!)}</p>
      </Show>

      <Dialog
        open={confirming()}
        onOpenChange={(open) => {
          if (!open && !deleting()) setConfirming(false);
        }}
      >
        <ResponsiveDialogContent dismissible={!deleting()}>
          <AuthHeader host="dialog" title={`Delete @${target()?.handle ?? ""}?`} />
          <div class="flex flex-col gap-3 p-4">
            <DialogDescription>
              Its connections, blocks and place in any organisation go with it. A profile that owns
              an organisation can't be deleted. This can't be undone.
            </DialogDescription>
            <Show when={failure()}>
              {(line) => (
                <Notice tone="danger" size="inline" alert>
                  {line()}
                </Notice>
              )}
            </Show>
          </div>
          <DialogActions onCancel={() => setConfirming(false)} cancelDisabled={deleting()}>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              class="max-md:h-10"
              busy={deleting()}
              onClick={() => void confirmDelete()}
            >
              {deleting() ? "Deleting…" : "Delete profile"}
            </Button>
          </DialogActions>
        </ResponsiveDialogContent>
      </Dialog>
    </section>
  );
}

/** The HTTP status a failed profile call carries, when it carries one. */
function statusOf(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null || !("status" in err)) return undefined;
  return typeof err.status === "number" ? err.status : undefined;
}
