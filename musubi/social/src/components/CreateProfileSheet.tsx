import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { CreateProfileForm } from "@osn/auth-ui/CreateProfileForm";
import { useAuth } from "@osn/client/solid";
import { Dialog } from "@shared/ui/ui/dialog";
import { createEffect, createSignal } from "solid-js";

import { registrationClient } from "../lib/authClients";
import { closeCreateProfile, createProfileOpen } from "../lib/create-profile";
import { ResponsiveDialogContent } from "./ResponsiveDialogContent";

/**
 * "Create a new profile": `@osn/auth-ui`'s form in the app's sheet, the shape
 * every dialog has (DESIGN.md §Responsive layout). Opened through
 * `openCreateProfile` and drawn once by `ShellNotices`.
 *
 * Escape, a press outside and a drag down close it, as Cancel does, but never
 * while the create request runs, since Cancel is disabled then too. Success
 * closes it. It closes when the session ends, so a sheet left open is not
 * still open, unasked, when the next account signs in.
 *
 * Focus goes back to what opened it: the account menu's trigger, which the
 * menu hands focus back to before the sheet opens, or Settings' "Add a
 * profile". If that has gone — the shell switched at 768px while the sheet
 * was open — it goes to the shell's account trigger now on the page.
 */
export function CreateProfileSheet() {
  const { session } = useAuth();
  const [creating, setCreating] = createSignal(false);
  let opener: HTMLElement | null = null;

  createEffect(() => {
    if (!session()) closeCreateProfile();
  });

  return (
    <Dialog
      open={createProfileOpen()}
      onOpenChange={(next) => {
        if (!next) closeCreateProfile();
      }}
    >
      <ResponsiveDialogContent
        dismissible={!creating()}
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          opener = active instanceof HTMLElement && active !== document.body ? active : null;
        }}
        onCloseAutoFocus={(event) => {
          if (opener?.isConnected) return;
          event.preventDefault();
          document.querySelector<HTMLElement>("[data-account-menu]")?.focus();
        }}
      >
        <AuthHeader host="dialog" title="Create a new profile" />
        {/* The form draws its own padded body and its footer. */}
        <CreateProfileForm
          checkHandle={registrationClient.checkHandle}
          onSuccess={closeCreateProfile}
          onCancel={closeCreateProfile}
          onBusyChange={setCreating}
        />
      </ResponsiveDialogContent>
    </Dialog>
  );
}
