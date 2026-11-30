import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { createEffect, on, Show } from "solid-js";

import { canRetryLoad, loadFailureDetail } from "./error-lines";

/**
 * The line drawn in place of a list or status that failed to load: its own
 * lead ("Your passkeys didn't load."), the map's sentence only when it adds
 * something, and a Try again that reloads. Try again is left out once the
 * session has ended, since no retry can work then, and while `retrying` says
 * a retry is out, so clicks never stack up requests against a rate limit the
 * line may be naming. Exported as `@osn/auth-ui/LoadFailed`, so a host app's
 * failed loads read as the settings views' do.
 *
 * A Try again pressed with focus on it keeps the reader's place: while it is
 * away, focus rests on the line, which Tab never reaches and so draws no focus
 * mark, and it goes back to Try again if the retry fails too.
 */
export function LoadFailed(props: {
  lead: string;
  error: unknown;
  onRetry: () => void;
  retrying?: boolean;
}) {
  let line!: HTMLDivElement;
  // Whether Try again held focus when it was last pressed.
  let heldFocus = false;
  const retry = () => {
    heldFocus = line.contains(document.activeElement);
    props.onRetry();
  };
  createEffect(
    on(
      () => Boolean(props.retrying),
      (retrying) => {
        if (!heldFocus) return;
        if (retrying) {
          line.focus();
          return;
        }
        heldFocus = false;
        if (document.activeElement === line) line.querySelector("button")?.focus();
      },
      { defer: true },
    ),
  );
  return (
    <div ref={line} tabIndex={-1} class="focus:outline-none">
      <Notice tone="danger" size="inline" alert>
        {[props.lead, loadFailureDetail(props.error)].filter(Boolean).join(" ")}{" "}
        <Show when={canRetryLoad(props.error) && !props.retrying}>
          <NoticeAction onClick={retry}>Try again</NoticeAction>
        </Show>
      </Notice>
    </div>
  );
}
