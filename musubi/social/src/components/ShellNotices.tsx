import { InlineAction } from "@osn/auth-ui/InlineAction";
import { describeAuthError } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { Button } from "@shared/ui/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { Dynamic } from "solid-js/web";

import { osnAuth } from "../lib/auth";
import { createProfileSheet } from "../lib/create-profile";
import { PageCacheScope } from "../lib/page-cache";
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
 * again.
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
  createEffect(() => {
    if (session()) setSignedOut(false);
  });

  const listFailed = () => (session() && !signedOut() ? profilesError() : undefined);
  const dialogsFailed = () => !session() && dialogs.failed();

  return (
    <>
      {/* Here because the shell mounts this once, on every route but the bare
          ones, and keeps it across navigation and the breakpoint switch: the
          page cache follows the session with no page reading it, and is
          cleared when the shell goes. In the shell's lazy chunk rather than
          the entry. */}
      <PageCacheScope />
      {/* Here for the same reason: drawn once, above the shell switch, so a
          create-profile sheet opened from either shell's account menu stays
          open across 768px. Nothing until its chunk is in. */}
      <Show when={createProfileSheet()}>{(Sheet) => <Dynamic component={Sheet()} />}</Show>
      <Show when={signedOut() || listFailed() !== undefined || dialogsFailed()}>
        <div class="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pt-6 md:px-8 md:pt-8">
          <Show when={signedOut()}>
            <Notice tone="info" size="sm" alert>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span>You've been signed out.</span>
                {/* Opens once the dialogs' chunk is in, fetching it again if
                  it failed: a click never opens a dialog later, unasked. */}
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
            <Notice tone="danger" size="inline" alert>
              {["Your profiles didn't load.", failureDetail(listFailed())]
                .filter(Boolean)
                .join(" ")}{" "}
              {/* Gone while a retry is out, so clicks never stack up requests
                against the rate limit the line may be naming. */}
              <Show when={!profiles.loading}>
                <InlineAction onClick={() => void refetchProfiles()}>Try again</InlineAction>
              </Show>
            </Notice>
          </Show>
        </div>
      </Show>
    </>
  );
}

/**
 * The copy map's sentence, only when it says more than "didn't load" beside
 * a Try again: a `429` says to wait, status `0` to check the connection.
 */
function failureDetail(err: unknown): string | undefined {
  let status: unknown;
  try {
    status =
      typeof err === "object" && err !== null ? (err as { status?: unknown }).status : undefined;
  } catch {
    // A throwing getter is not a status.
    return undefined;
  }
  return status === 429 || status === 0 ? describeAuthError(err) : undefined;
}
