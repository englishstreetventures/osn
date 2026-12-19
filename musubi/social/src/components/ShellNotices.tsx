import { LoadFailed } from "@osn/auth-ui/LoadFailed";
import { useAuth } from "@osn/client/solid";
import { Button } from "@shared/ui/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import { useLocation } from "@solidjs/router";
import { createEffect, createSignal, dynamicComponent, isPending, onCleanup, Show } from "solid-js";

import { osnAuth } from "../lib/auth";
import { createProfileSheet } from "../lib/create-profile";
import { PageCacheScope } from "../lib/page-cache";
import { clearShellError, shellError } from "../lib/shell-error";
import { useShellDialogs } from "./ShellDialogs";
import { LOAD_FAILED } from "./ShellFrame";

/**
 * What the shell says about the session itself, above every page.
 *
 * **Signed out.** When the runtime ends the session — a refused renewal, or
 * another tab signing out or into another account — the page says so and
 * offers Sign in, rather than dropping to signed-out views with no word. One
 * notice however many requests failed: the runtime reports an end once, and
 * this holds one flag. A cold load with no session and a log out from this
 * tab say nothing; neither is an end the runtime reports. A new session
 * clears it.
 *
 * **Profiles failed.** The account's profile list did not load. The shell
 * keeps the last list it had; this says the list is stale, and offers to list
 * again, in `@osn/auth-ui`'s failed-load line, as the Security views do.
 *
 * **An account-menu action failed.** A profile switch, a sign-out or the
 * create-profile sheet's load that failed says so here, first, in the line
 * `shell-error.ts` holds: the menu that ran it has closed, so nothing else of
 * it is left to stand by. The line goes when the next of those actions
 * starts, when the page moves to another path, and when a session arrives
 * after none, so a line about one page or one account does not stay over the
 * next.
 *
 * **Sign-in failed to load.** Signed out, the sign-in and create-account
 * dialogs' chunk did not load, so every Sign in stays invisible; this says to
 * reload, in the shell frame's words. A load that succeeds later (the other
 * shell's, after a crossing) takes it away.
 */
export function ShellNotices() {
  const { session, profiles, profilesError, refetchProfiles } = useAuth();
  const dialogs = useShellDialogs();
  const [signedOut, setSignedOut] = createSignal(false);

  onCleanup(
    osnAuth.onSessionChange((change) => {
      if (change.kind === "ended") setSignedOut(true);
    }),
  );
  createEffect(
    () => session(),
    (now) => {
      if (now) setSignedOut(false);
    },
  );
  const location = useLocation();
  createEffect(
    () => location.pathname,
    () => clearShellError(),
    { defer: true },
  );
  createEffect(
    () => Boolean(session()),
    (signedIn, wasSignedIn) => {
      if (signedIn && wasSignedIn === false) clearShellError();
    },
  );
  const ProfileSheet = dynamicComponent(() => createProfileSheet());

  const listFailed = () => (session() && !signedOut() ? profilesError() : undefined);
  const dialogsFailed = () => !session() && dialogs.failed();

  return (
    <>
      <PageCacheScope />
      <ProfileSheet />
      <Show
        when={shellError() !== null || signedOut() || listFailed() !== undefined || dialogsFailed()}
      >
        <div class="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pt-6 md:px-8 md:pt-8">
          <Show when={shellError()}>
            {(line) => (
              <Notice tone="danger" size="inline" alert>
                {line()}
              </Notice>
            )}
          </Show>
          <Show when={signedOut()}>
            <Notice tone="info" size="sm">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span role="alert">You've been signed out.</span>
                <Button
                  variant="secondary"
                  size="sm"
                  class="max-md:h-10"
                  onClick={() =>
                    void dialogs.load().then(
                      () => dialogs.open("sign-in"),
                      () => {},
                    )
                  }
                >
                  Sign in
                </Button>
              </div>
            </Notice>
          </Show>
          <Show when={dialogsFailed()}>
            <Notice tone="danger" size="inline" alert>
              {LOAD_FAILED}
            </Notice>
          </Show>
          <Show when={listFailed() !== undefined}>
            <LoadFailed
              lead="Your profiles didn't load."
              error={listFailed()}
              onRetry={() => void refetchProfiles()}
              retrying={isPending(() => profiles())}
            />
          </Show>
        </div>
      </Show>
    </>
  );
}
