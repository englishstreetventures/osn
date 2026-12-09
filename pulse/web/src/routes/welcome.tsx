import { useAuth } from "@shared/rp-auth/solid";
import { useNavigate } from "@solidjs/router";
import { createMemo, Show } from "solid-js";

import { OnboardingStepper } from "../components/onboarding/OnboardingStepper";
import { markOnboardingResolvedThisSession } from "../lib/onboarding";
import { displayNameOf } from "../lib/utils";

/**
 * Route component for `/welcome`. The first-run gate in `App.tsx` is what
 * routes new users here; this page is also reachable directly so users who
 * skipped earlier can resume onboarding.
 *
 * Unauthenticated visitors get redirected home — the gate doesn't apply
 * to anonymous browsing of the public discovery feed.
 */
export function WelcomePage() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const displayName = createMemo(() => displayNameOf(session() ?? null));

  const handleCompleted = (profileId: string) => {
    markOnboardingResolvedThisSession(profileId);
    navigate("/", { replace: true });
  };

  return (
    <Show
      when={session()}
      fallback={
        <div class="onb-root">
          <div class="onb-shell">
            <h1 class="onb-headline">Sign in to continue</h1>
            <p class="onb-subhead">You need an OSN account to set up Pulse.</p>
          </div>
        </div>
      }
    >
      {(signedIn) => (
        <OnboardingStepper
          displayName={displayName()}
          profileId={signedIn().osnProfileId}
          onCompleted={() => handleCompleted(signedIn().osnProfileId)}
        />
      )}
    </Show>
  );
}

export default WelcomePage;
