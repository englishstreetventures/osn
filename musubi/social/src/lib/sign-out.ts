import { describeAuthError } from "@osn/client";
import { toast } from "@shared/toast";

import { PRODUCT_NAME } from "./auth";
import { clearEmailLinkSecret } from "./email-link";
import { clearPendingAuthWaits } from "./pending-waits";
import { clearShellError, showShellError } from "./shell-error";

/**
 * Signs the page out and says how it went: "Signed out" in a toast once
 * osn-api has cleared its cookies; otherwise the shell's line above the page
 * (`shell-error.ts`) says the browser may still be signed in, since a reload
 * can sign it back in from a cookie osn-api never cleared, or, when the page
 * could not forget the session, that it could not sign out and the copy map's
 * sentence. Used by the account menu's Sign out, and by Settings → Security
 * when a device signed out there turns out to be this one.
 */
export async function signOut(logout: () => Promise<boolean>): Promise<void> {
  clearShellError();
  clearPendingAuthWaits();
  clearEmailLinkSecret();
  let cleared: boolean;
  try {
    cleared = await logout();
  } catch (err) {
    showShellError(`Couldn't sign out. ${describeAuthError(err)}`);
    return;
  }
  if (cleared) toast.success("Signed out");
  else {
    showShellError(
      `We couldn't reach ${PRODUCT_NAME}, so this browser may still be signed in. Reload and sign out again.`,
    );
  }
}
