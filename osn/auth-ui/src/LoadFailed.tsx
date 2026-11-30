import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { Show } from "solid-js";

import { canRetryLoad, loadFailureDetail } from "./error-lines";

/**
 * The line drawn in place of a list or status that failed to load: its own
 * lead ("Your passkeys didn't load."), the map's sentence only when it adds
 * something, and a Try again that reloads. Try again is left out once the
 * session has ended, since no retry can work then, and while `retrying` says
 * a retry is out, so clicks never stack up requests against a rate limit the
 * line may be naming. Exported as `@osn/auth-ui/LoadFailed`, so a host app's
 * failed loads read as the settings views' do.
 */
export function LoadFailed(props: {
  lead: string;
  error: unknown;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <Notice tone="danger" size="inline" alert>
      {[props.lead, loadFailureDetail(props.error)].filter(Boolean).join(" ")}{" "}
      <Show when={canRetryLoad(props.error) && !props.retrying}>
        <NoticeAction onClick={props.onRetry}>Try again</NoticeAction>
      </Show>
    </Notice>
  );
}
