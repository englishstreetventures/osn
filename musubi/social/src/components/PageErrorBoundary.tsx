import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { useLocation } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Errored, Show } from "solid-js";

/**
 * Catches a page that throws while it renders, so one broken page does not
 * blank the app: the rail, the tab bar and the account banners sit outside it
 * and stay drawn. The fallback never shows the error's own text. It offers
 * Try again, which draws the page again from the start, so the reads it makes
 * as it mounts go out again; and it resets by itself when the path changes,
 * so the navigation still leads somewhere.
 *
 * Free of `@osn/client`: it is in the entry chunk, which the cold
 * `/authorize` landing downloads too. The fallback is drawn from that chunk
 * alone, never loaded on demand: a page most often fails because its own
 * chunk did not arrive, and a fallback that needed a fetch would fail the
 * same way and blank the app.
 */
export function PageErrorBoundary(props: { children?: JSX.Element }) {
  const location = useLocation();
  const [attempt, setAttempt] = createSignal(1);
  return (
    <Errored
      fallback={(_error, reset) => {
        createEffect(
          () => location.pathname,
          () => reset(),
          { defer: true },
        );
        return (
          <div class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
            <Notice
              tone="danger"
              size="inline"
              alert
              action={
                <NoticeAction
                  onClick={() => {
                    setAttempt((n) => n + 1);
                    reset();
                  }}
                >
                  Try again
                </NoticeAction>
              }
            >
              This page didn't load.
            </Notice>
          </div>
        );
      }}
    >
      <Show when={attempt()} keyed>
        {(_attempt) => props.children}
      </Show>
    </Errored>
  );
}
