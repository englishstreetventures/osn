import { describeAuthError } from "@osn/client";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, Match, Show, Switch } from "solid-js";

import { PRODUCT_NAME } from "../lib/auth";
import { clearDisownToken, disownToken } from "../lib/disown";
import { disownRecovery } from "../lib/disown-client";

type State = "missing" | "confirm" | "done";

/**
 * `/recovery/disown`: the bare route opened from the "this wasn't me" link in
 * an account-recovery email. Requires an explicit button press before calling
 * `POST /recovery/disown` so link scanners cannot spend the token on load.
 */
export function DisownRecoveryPage() {
  const token = disownToken();
  const [state, setState] = createSignal<State>(token ? "confirm" : "missing");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const takeFocus = (el: HTMLElement) => queueMicrotask(() => el.focus());

  async function submit() {
    if (!token || busy()) return;
    setBusy(true);
    setError(null);
    try {
      await disownRecovery(token);
      clearDisownToken();
      setState("done");
    } catch (err) {
      setError(describeAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main class="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-6 py-10">
      <p class="text-foreground text-title text-center font-medium" translate="no">
        {PRODUCT_NAME}
      </p>
      <Switch>
        <Match when={state() === "missing"}>
          <Card padding="lg" class="flex flex-col gap-6">
            <div class="flex flex-col gap-2">
              <h1
                ref={takeFocus}
                tabindex="-1"
                class="text-foreground text-title font-medium focus:outline-none"
              >
                This link is no longer valid
              </h1>
              <p class="text-muted-foreground text-body">
                Open the link straight from your security email to undo an account recovery. Links
                work once and expire after 72 hours.
              </p>
            </div>
            <a
              href="/"
              class={buttonVariants({
                variant: "secondary",
                size: "lg",
                class: "w-full max-md:h-11",
              })}
            >
              Go to {PRODUCT_NAME}
            </a>
          </Card>
        </Match>
        <Match when={state() === "confirm"}>
          <Card padding="lg" class="flex flex-col gap-6">
            <div class="flex flex-col gap-2">
              <h1
                ref={takeFocus}
                tabindex="-1"
                class="text-foreground text-title font-medium focus:outline-none"
              >
                Undo this account recovery?
              </h1>
              <p class="text-muted-foreground text-body">
                This signs out every device on your account, removes any passkeys, authenticator
                app, or recovery codes added during this recovery, and lifts the recovery cooldown
                so you can recover again if needed.
              </p>
              <Show when={error()}>
                {(message) => (
                  <Notice tone="danger" size="inline" alert>
                    {message()}
                  </Notice>
                )}
              </Show>
            </div>
            <output class="sr-only" aria-live="polite" aria-atomic="true">
              {busy() ? "Undoing recovery…" : ""}
            </output>
            <Button size="lg" class="w-full max-md:h-11" busy={busy()} onClick={submit}>
              {busy() ? "Undoing recovery…" : "Undo this recovery"}
            </Button>
          </Card>
        </Match>
        <Match when={state() === "done"}>
          <Card padding="lg" class="flex flex-col gap-6">
            <div class="flex flex-col gap-2">
              <h1
                ref={takeFocus}
                tabindex="-1"
                class="text-foreground text-title font-medium focus:outline-none"
              >
                Recovery undone
              </h1>
              <p class="text-muted-foreground text-body">
                If this link was still active, we signed out every device and removed credentials
                added during that recovery. Sign in on {PRODUCT_NAME} with your passkey.
              </p>
            </div>
            <a href="/" class={buttonVariants({ size: "lg", class: "w-full max-md:h-11" })}>
              Go to {PRODUCT_NAME}
            </a>
          </Card>
        </Match>
      </Switch>
    </main>
  );
}
