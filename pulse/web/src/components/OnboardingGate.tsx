import { useAuth } from "@shared/rp-auth/solid";
import { useLocation, useNavigate } from "@solidjs/router";
import { createEffect } from "solid-js";

import { fetchOnboardingStatus, isOnboardingResolvedThisSession } from "../lib/onboarding";
import { createRead } from "../lib/read";

/**
 * First-run gate. While a session exists, fetch onboarding status. If the
 * account hasn't completed onboarding (and the user hasn't already chosen
 * to skip this session), redirect to `/welcome`. Anonymous browsers are
 * unaffected — Pulse's public discovery surface stays open.
 *
 * The gate is keyed on the signed-in profile id, so signing out and back in
 * as someone else re-runs the check while an ordinary re-render does not.
 *
 * Lives in its own module (rather than inline in `App.tsx`) so the
 * redirect logic — the only seam between this feature and every other
 * route — has direct unit-test coverage.
 */
export function OnboardingGate() {
  const { session } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const fetchKey = () => {
    const profileId = session()?.osnProfileId ?? null;
    if (!profileId) return null;
    if (isOnboardingResolvedThisSession(profileId)) return null;
    return profileId;
  };

  const status = createRead(fetchKey, () => fetchOnboardingStatus());

  createEffect(
    () => {
      const s = status();
      return (
        !!s &&
        s.completedAt === null &&
        !isOnboardingResolvedThisSession(session()?.osnProfileId) &&
        location.pathname !== "/welcome"
      );
    },
    (incomplete) => {
      if (incomplete) navigate("/welcome", { replace: true });
    },
  );

  return null;
}
