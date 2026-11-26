import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { DialogActions } from "@osn/auth-ui/DialogActions";
import { describeAuthError, type PublicProfile } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Chip } from "@shared/ui/ui/chip";
import { Dialog, DialogDescription } from "@shared/ui/ui/dialog";
import { createMemo, createSignal, For, onMount, Show } from "solid-js";

import { openCreateProfile, preloadCreateProfile } from "../lib/create-profile";
import { switching } from "../lib/profile-switch";
import { getTokenClaims } from "../lib/utils";
import { ProfileAvatar } from "./Avatars";
import { ResponsiveDialogContent } from "./ResponsiveDialogContent";

/**
 * Settings → Profile's list of the account's profiles: each in a row, the one
 * in use marked "Active", every other one with Delete; then "Add a profile",
 * which opens the create-profile sheet (DESIGN.md §Layout, Settings'
 * profiles).
 *
 * The profile in use is the provider's active profile, or until that lands
 * the one the access token names. With neither known, no row offers Delete:
 * deleting the profile in use would move the session to another one behind
 * the reader's back, so its row never offers it, as the current device's
 * session row offers no Revoke.
 *
 * Delete asks first, in the app's sheet; osn-api asks for no step-up to
 * delete a profile. It is held while a profile switch runs, which could be
 * switching to the very profile. Deleting refetches the session, which starts
 * a new page-cache scope (`page-cache.ts`): every cached page reads again, so
 * no list keeps a connection to the profile that went. A refusal says why in
 * a toast, the copy map's sentence after the lead; osn-api answers a `400`
 * for a profile that owns an organisation and for one already gone, so a
 * `400` also lists the profiles again, and a profile deleted elsewhere leaves.
 */
export function ProfilesSection() {
  const { session, profiles, activeProfileId, deleteProfile, refetchProfiles } = useAuth();
  const all = () => profiles() ?? [];
  const inUse = createMemo(
    () => activeProfileId() ?? getTokenClaims(session()?.accessToken ?? null).profileId,
  );
  const mayDelete = (profile: PublicProfile) =>
    all().length > 1 && inUse() !== null && profile.id !== inUse();

  const [target, setTarget] = createSignal<PublicProfile | null>(null);
  const [deleting, setDeleting] = createSignal(false);

  // "Add a profile" opens at once on a press.
  onMount(preloadCreateProfile);

  async function confirmDelete() {
    const profile = target();
    if (!profile || deleting()) return;
    setDeleting(true);
    try {
      await deleteProfile(profile.id);
      toast.success(`Deleted @${profile.handle}`);
    } catch (err) {
      toast.error(`Couldn't delete @${profile.handle}. ${describeAuthError(err)}`);
      if (statusOf(err) === 400) void refetchProfiles();
    } finally {
      setDeleting(false);
      setTarget(null);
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
      <ul class="flex flex-col gap-2">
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
                    onClick={() => setTarget(profile)}
                  >
                    Delete
                  </Button>
                </Show>
              </Card>
            </li>
          )}
        </For>
      </ul>
      <Button
        variant="secondary"
        size="sm"
        class="mt-3 max-md:h-10"
        onClick={() => void openCreateProfile()}
      >
        Add a profile
      </Button>

      <Dialog
        open={target() !== null}
        onOpenChange={(open) => {
          if (!open && !deleting()) setTarget(null);
        }}
      >
        <ResponsiveDialogContent dismissible={!deleting()}>
          <AuthHeader host="dialog" title={`Delete @${target()?.handle ?? ""}?`} />
          <div class="flex flex-col gap-2 p-4">
            <DialogDescription>
              Its connections, blocks and place in any organisation go with it. This can't be
              undone.
            </DialogDescription>
            <p class="text-muted-foreground text-body">
              A profile that owns an organisation can't be deleted.
            </p>
          </div>
          <DialogActions onCancel={() => setTarget(null)} cancelDisabled={deleting()}>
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
