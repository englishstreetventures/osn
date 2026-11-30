import { useAuth } from "@osn/client/solid";
import { Button } from "@shared/ui/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@shared/ui/ui/card";
import { Dialog, DialogContent } from "@shared/ui/ui/dialog";
import { createSignal, Show } from "solid-js";

import { AuthHeader } from "./AuthHeader";
import { CreateProfileForm } from "./CreateProfileForm";

/**
 * Spelled with the package's former name. The value is an opaque
 * `localStorage` key, and every browser that has already dismissed the prompt
 * holds it under this string — renaming it would show the prompt again to
 * exactly the people who said no.
 */
const DISMISSED_KEY = "@osn/ui:profile_onboarding_dismissed";

export interface ProfileOnboardingProps {
  checkHandle?: (handle: string, signal?: AbortSignal) => Promise<{ available: boolean }>;
  dismissible?: boolean;
  /**
   * The host's own create-profile sheet. Given, "Create profile" calls it and
   * the card opens no sheet of its own, so a host that offers profiles in
   * several places draws one sheet for all of them; `checkHandle` is then
   * the host's to pass to its sheet.
   */
  onCreate?: () => void;
}

export function ProfileOnboarding(props: ProfileOnboardingProps) {
  const { session, profiles } = useAuth();

  const [dismissed, setDismissed] = createSignal(localStorage.getItem(DISMISSED_KEY) === "1");
  const [showCreate, setShowCreate] = createSignal(false);
  const [creating, setCreating] = createSignal(false);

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
              {/* 28px from `md`; 40px below it, the touch floor. */}
              <Button
                variant="ghost"
                size="icon"
                class="h-7 w-7 shrink-0 max-md:h-10 max-md:w-10"
                onClick={dismiss}
                aria-label="Dismiss"
              >
                <CloseIcon />
              </Button>
            </Show>
          </div>
        </CardHeader>
        <CardContent>
          <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary mb-3">
            Profiles let you separate personal and professional presence. Create a second profile to
            try it out.
          </p>
          <Button
            size="sm"
            class="max-md:h-10"
            onClick={() => (props.onCreate ? props.onCreate() : setShowCreate(true))}
          >
            Create profile
          </Button>
        </CardContent>
      </Card>

      <Show when={!props.onCreate}>
        <Dialog open={showCreate()} onOpenChange={setShowCreate}>
          {/* Escape, a press outside and a drag down close it, as Cancel does —
            but never while the create request runs, since Cancel is disabled
            then too: `dismissible` refuses all three at the panel. Success
            still closes it, through `open`. */}
          <DialogContent presentation="sheet" class="md:max-w-sm" dismissible={!creating()}>
            <AuthHeader host="dialog" title="Create a new profile" />
            {/* The form draws its own padded body and its footer. */}
            <CreateProfileForm
              checkHandle={props.checkHandle}
              onSuccess={() => setShowCreate(false)}
              onCancel={() => setShowCreate(false)}
              onBusyChange={setCreating}
            />
          </DialogContent>
        </Dialog>
      </Show>
    </Show>
  );
}

/** A cross, 14px: an inline SVG, never a font glyph (DESIGN.md §5). */
function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="h-3.5 w-3.5"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
