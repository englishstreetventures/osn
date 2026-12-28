import { buttonClass } from "@cire/ui/button";
import { Show } from "solid-js";

import { overviewRoute, serializeRoute } from "../lib/dashboard-route";
import { followInApp } from "../lib/link-click";
import type { WeddingSummary } from "../lib/wedding-summary";
import { warmSetup } from "./setup/load-setup";
import { setupPageOf } from "./setup/setup-host";

/** The way back into a wedding's setup, over every module of its dashboard, for
 *  an owner until setup is finished. */
export default function FinishSetupLink(props: { wedding: WeddingSummary; onOpen: () => void }) {
  return (
    <Show when={setupPageOf(props.wedding)}>
      {(page) => (
        <p class="page-measure flex flex-wrap items-center gap-x-4 gap-y-2">
          <span class="font-body text-text-muted text-ui-sm">Setup is not finished.</span>
          <a
            href={serializeRoute(overviewRoute(props.wedding.id, page()))}
            class={buttonClass({ variant: "outline", size: "sm" })}
            onPointerEnter={warmSetup}
            onFocus={warmSetup}
            onClick={(event) =>
              followInApp({ href: event.currentTarget.href, onOpen: props.onOpen })(event)
            }
          >
            Finish setting up
          </a>
        </p>
      )}
    </Show>
  );
}
