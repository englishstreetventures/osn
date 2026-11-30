import { useAuth } from "@osn/client/solid";
import { Button } from "@shared/ui/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@shared/ui/ui/card";
import { createSignal, Show } from "solid-js";

import { DismissButton } from "./DismissButton";

/**
 * Spelled with the package's former name. The value is an opaque
 * `localStorage` key, and every browser that has already dismissed the prompt
 * holds it under this string — renaming it would show the prompt again to
 * exactly the people who said no.
 */
const DISMISSED_KEY = "@osn/ui:profile_onboarding_dismissed";

export interface ProfileOnboardingProps {
  dismissible?: boolean;
  /**
   * Opens the host's create-profile sheet. The card draws no sheet of its
   * own: a host that offers profiles in several places draws one sheet for
   * all of them, around `CreateProfileForm`.
   */
  onCreate: () => void;
}

/**
 * "Add another profile": a card for an account of one profile that has not
 * put it away, whose "Create profile" hands over to the host's sheet.
 */
export function ProfileOnboarding(props: ProfileOnboardingProps) {
  const { session, profiles } = useAuth();

  const [dismissed, setDismissed] = createSignal(localStorage.getItem(DISMISSED_KEY) === "1");

  function dismiss() {
    setDismissed(true);
    localStorage.setItem(DISMISSED_KEY, "1");
  }

  const visible = () => session() && profiles()?.length === 1 && !dismissed();

  return (
    <Show when={visible()}>
      <Card>
        <CardHeader>
          <div class="flex items-center justify-between">
            <CardTitle>Add another profile</CardTitle>
            <Show when={props.dismissible}>
              <DismissButton onClick={dismiss} />
            </Show>
          </div>
        </CardHeader>
        <CardContent>
          <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary mb-3">
            Profiles let you separate personal and professional presence. Create a second profile to
            try it out.
          </p>
          <Button size="sm" class="max-md:h-10" onClick={() => props.onCreate()}>
            Create profile
          </Button>
        </CardContent>
      </Card>
    </Show>
  );
}
