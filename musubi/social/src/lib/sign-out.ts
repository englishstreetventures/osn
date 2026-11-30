import { toast } from "@shared/toast";

import { PRODUCT_NAME } from "./auth";

/**
 * Signs the page out and says how it went, in one toast: "Signed out" once
 * osn-api has cleared its cookies, and otherwise that the browser may still be
 * signed in, since a reload can sign it back in from a cookie osn-api never
 * cleared. Used by the account menu's Sign out, and by Settings → Security
 * when a device signed out there turns out to be this one.
 */
export async function signOut(logout: () => Promise<boolean>): Promise<void> {
  let cleared: boolean;
  try {
    cleared = await logout();
  } catch {
    toast.error("Couldn't sign out. Try again.");
    return;
  }
  if (cleared) toast.success("Signed out");
  else {
    toast.error(
      `We couldn't reach ${PRODUCT_NAME}, so this browser may still be signed in. Reload and sign out again.`,
    );
  }
}
