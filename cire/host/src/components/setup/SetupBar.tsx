import Button from "@cire/ui/button";
import { WordmarkPlaceholder } from "@cire/ui/wordmark";
import { Show } from "solid-js";

import type { SetupSession } from "./setup-session";

/** Setup's bar: Back, how far the couple are, and the way out. */
export default function SetupBar(props: { session: SetupSession }) {
  const names = () => props.session.visit().page === "names";
  return (
    <header class="border-border bg-bg sticky top-0 z-10 border-b">
      <div class="page-frame flex h-[calc(var(--chrome-h)-1px)] items-center gap-3">
        <WordmarkPlaceholder />
        <Show when={!names()}>
          <Button variant="subtle" type="button" onClick={() => props.session.back()}>
            Back
          </Button>
        </Show>
        <p id="setup-step" class="font-body text-text-muted text-ui-sm tabular-nums">
          Step {props.session.step()}
          <Show when={props.session.total()}>{(total) => <> of {total()}</>}</Show>
        </p>
        <Button
          variant="subtle"
          type="button"
          class="ml-auto"
          onClick={() => props.session.leave()}
        >
          {names() ? "Not now" : "Finish later"}
        </Button>
      </div>
    </header>
  );
}
