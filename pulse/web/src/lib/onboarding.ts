import { api } from "./api";

/**
 * Mirrors `INTEREST_CATEGORIES` in `pulse/api/src/services/onboarding.ts`.
 * Must stay in sync with that list — the wire schema enforces it.
 */
export const INTEREST_CATEGORIES = [
  "music",
  "food",
  "sports",
  "arts",
  "tech",
  "community",
  "education",
  "social",
  "nightlife",
  "outdoor",
  "family",
] as const;

export type InterestCategory = (typeof INTEREST_CATEGORIES)[number];

export type PermOutcome = "granted" | "denied" | "prompt" | "unsupported";

interface OnboardingStatus {
  completedAt: string | null;
  interests: readonly string[];
  notificationsOptIn: boolean;
  eventRemindersOptIn: boolean;
  notificationsPerm: PermOutcome;
  locationPerm: PermOutcome;
}

export interface CompleteOnboardingPayload {
  interests: InterestCategory[];
  notificationsOptIn: boolean;
  eventRemindersOptIn: boolean;
  notificationsPerm: PermOutcome;
  locationPerm: PermOutcome;
}

export async function fetchOnboardingStatus(): Promise<OnboardingStatus | null> {
  const { data, error } = await api.me.onboarding.get();
  if (error || !data || !("completedAt" in data)) return null;
  return data as OnboardingStatus;
}

export async function completeOnboarding(
  payload: CompleteOnboardingPayload,
): Promise<OnboardingStatus> {
  const { data, error } = await api.me.onboarding.complete.post(payload);
  if (error) {
    const message =
      typeof error === "object" && error && "value" in error
        ? JSON.stringify(error.value)
        : "Failed to complete onboarding";
    throw new Error(message);
  }
  if (!data || !("completedAt" in data)) {
    throw new Error("Unexpected onboarding response");
  }
  return data as OnboardingStatus;
}

/**
 * Asks the platform for geolocation permission AND a one-shot fix.
 * The fix itself is discarded — discovery re-acquires location at
 * query time (no home address is persisted, per privacy direction).
 *
 * Returns the resolved permission state. `unsupported` indicates the
 * runtime has no geolocation API at all (rare; only old WebViews).
 */
export async function requestLocationPermission(): Promise<PermOutcome> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return "unsupported";
  }
  return new Promise<PermOutcome>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve("granted"),
      (err) => {
        resolve(err.code === err.PERMISSION_DENIED ? "denied" : "prompt");
      },
      { timeout: 8000, maximumAge: 60_000, enableHighAccuracy: false },
    );
  });
}

/**
 * Asks the platform for notification permission. Web spec returns one of
 * `default | granted | denied`; we map `default` → `prompt` so it's the
 * same union as location.
 */
export async function requestNotificationPermission(): Promise<PermOutcome> {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  try {
    const result = await Notification.requestPermission();
    if (result === "granted") return "granted";
    if (result === "denied") return "denied";
    return "prompt";
  } catch {
    return "unsupported";
  }
}

const RESOLVED_KEY = "pulse:onboarding-resolved";

/**
 * Records, for this tab, that `profileId` finished or skipped onboarding, so
 * the first-run gate stops sending it to `/welcome`. Another profile signed in
 * on the same tab is not covered and fetches its own status.
 */
export function markOnboardingResolvedThisSession(profileId: string): void {
  try {
    sessionStorage.setItem(RESOLVED_KEY, profileId);
  } catch {}
}

/** Whether {@link markOnboardingResolvedThisSession} ran for `profileId` in this tab. */
export function isOnboardingResolvedThisSession(profileId: string | null | undefined): boolean {
  if (!profileId) return false;
  try {
    return sessionStorage.getItem(RESOLVED_KEY) === profileId;
  } catch {
    return false;
  }
}
