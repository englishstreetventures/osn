import Button from "@cire/ui/button";
import { WordmarkPlaceholder } from "@cire/ui/wordmark";
import { Show } from "solid-js";

import type { SetupSession } from "./setup-session";

/** Setup's bar: Back, and the way out. Neither can be pressed while setup
 *  finishes, and each keeps the focus it has. */
export default function SetupBar(props: { session: SetupSession }) {
  const names = () => props.session.visit().page === "names";
  const isFinishing = () => props.session.frame() !== "open";
  return (
    <header class="sc-head">
      <div class="page-frame flex h-[calc(var(--chrome-h)-1px)] items-center gap-2">
        <WordmarkPlaceholder />
        <Show when={!names()}>
          <span aria-hidden="true" class="bg-border h-5 w-px shrink-0" />
          <Button
            variant="bare"
            type="button"
            class="mx-2 min-h-11"
            aria-disabled={isFinishing() ? "true" : undefined}
            onClick={() => props.session.back()}
          >
            Back
          </Button>
        </Show>
        <Button
          variant="bare"
          type="button"
          class="mr-2 ml-auto min-h-11"
          aria-disabled={isFinishing() ? "true" : undefined}
          onClick={() => props.session.leave()}
        >
          {names() ? "Not now" : "Finish later"}
        </Button>
      </div>
    </header>
  );
}
