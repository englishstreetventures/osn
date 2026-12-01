import { describeAuthError, type PublicProfile } from "@osn/client";
import { toast } from "@shared/toast";
import { createRoot, createSignal } from "solid-js";

import { clearShellError, showShellError } from "./shell-error";

/**
 * Whether a profile switch is running. One for the page, not one per account
 * menu: each shell draws its own menu, and a switch started in one keeps its
 * guard when the window crosses 768px and the other shell's menu draws.
 */
const [switching, setSwitching] = createRoot(() => createSignal(false));

export { switching };

/**
 * Switches to `profile` and says how it went: "Switched to" and the
 * profile's handle in a toast, or, refused, the shell's line above the page
 * (`shell-error.ts`): "Couldn't switch to" the handle, then the copy map's
 * sentence. A second switch while one runs does nothing, so no two race to
 * set the active profile; the guard clears however the first one ends.
 */
export async function switchToProfile(
  switchProfile: (profileId: string) => Promise<{ profile: PublicProfile }>,
  profile: Pick<PublicProfile, "id" | "handle">,
): Promise<void> {
  if (switching()) return;
  setSwitching(true);
  clearShellError();
  try {
    const result = await switchProfile(profile.id);
    toast.success(`Switched to @${result.profile.handle}`);
  } catch (err) {
    showShellError(`Couldn't switch to @${profile.handle}. ${describeAuthError(err)}`);
  } finally {
    setSwitching(false);
  }
}
