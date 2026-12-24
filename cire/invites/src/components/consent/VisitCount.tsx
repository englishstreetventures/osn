import { onSettled, Show } from "solid-js";

import { pageMayBeCounted, startVisitCount, visitCountToken } from "../../lib/consent/visit-count";
import { ConsentGate } from "./ConsentGate";

/**
 * Counts the visit with Cloudflare Web Analytics while the guest has not
 * switched it off. Draws nothing. A build with no token renders no gate, so it
 * adds no script and makes no request; nor does a page view whose address could
 * tell the script a claim code (see `pageMayBeCounted`).
 *
 * Render it only once the island has mounted: the gate then holds until the
 * guest's stored choice has been read, and a refusal never loads the script.
 */
export function VisitCount() {
  const token = pageMayBeCounted() ? visitCountToken() : undefined;

  return (
    <Show when={token} keyed>
      {(value) => (
        <ConsentGate category="visits" vendor="cloudflare-web-analytics" fallback="">
          <VisitCountScript token={value} />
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
