import { useAuth } from "@osn/client/solid";

/**
 * The account's profile cap once its profiles have reached it, else null.
 * The cap is the one osn-api sent with the list (`maxProfiles`), never a
 * number of the app's own. Below the cap, and while the cap is unknown (no
 * list yet, or an answer that named none), it is null and "Add a profile"
 * shows; osn-api still refuses a profile past the cap.
 *
 * A plain accessor, not a memo: it reads the list only where it is called,
 * so the account menu reads it only once its panel opens.
 */
export function useProfileCapReached(): () => number | null {
  const { profiles, maxProfiles } = useAuth();
  return () => {
    const cap = maxProfiles();
    return cap !== null && (profiles()?.length ?? 0) >= cap ? cap : null;
  };
}

/** What an account at its cap reads, in the account menu and in Settings. */
export function profileCapLine(cap: number): string {
  return `You've reached this account's limit of ${cap} ${cap === 1 ? "profile" : "profiles"}.`;
}
