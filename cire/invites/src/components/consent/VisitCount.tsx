import { onSettled, Show } from "solid-js";

import { startVisitCount, visitCountToken } from "../../lib/consent/visit-count";
import { ConsentGate } from "./ConsentGate";

/**
 * Counts the visit with Cloudflare Web Analytics while the guest has not
 * switched it off. Draws nothing. A build with no token renders no gate, so it
 * adds no script and makes no request.
 *
 * Render it only once the island has mounted: the gate then holds until the
 * guest's stored choice has been read, and a refusal never loads the script.
 */
export function VisitCount() {
  return (
    <Show when={visitCountToken()} keyed>
      {(token) => (
        <ConsentGate category="visits" vendor="cloudflare-web-analytics" fallback="">
          <VisitCountScript token={token} />
        </ConsentGate>
      )}
    </Show>
  );
}

function VisitCountScript(props: { token: string }) {
  onSettled(() => {
    startVisitCount(props.token);
  });
  return null;
}
