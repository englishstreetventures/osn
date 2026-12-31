import Button from "@cire/ui/button";
import type { SupportReason } from "@cire/ui/lib/support-requests";
import { NoticeAction } from "@shared/ui/ui/notice";
import { Show } from "solid-js";

import { useHelp, useHelpPlace } from "../lib/help";

/**
 * The way to Help at the foot of a page, under a hairline: one quiet button
 * that opens the form over the page. It draws nothing, its hairline included,
 * while Help is closed or not known.
 */
export default function HelpWithPage() {
  const help = useHelp();
  const place = useHelpPlace();
  return (
    <Show when={help.on() === true && place()}>
      {(about) => (
        <footer
          class="border-border mt-10 flex border-t pt-4"
          onPointerEnter={() => help.warm()}
          onFocusIn={() => help.warm()}
        >
          <Button variant="quiet" size="sm" type="button" onClick={() => help.ask(about())}>
            Help with this page
          </Button>
        </footer>
      )}
    </Show>
  );
}

/**
 * The way to Help at the end of a notice that says a plan is full, which goes
 * with the request. `line` sits on the notice's own line, as its action;
 * `button` stands beside the notice's own button.
 */
export function PlanFullHelp(props: { look: "line" | "button" }) {
  const help = useHelp();
  const place = useHelpPlace();
  const reason: SupportReason = "plan_full";
  return (
    <Show when={help.on() === true && place()}>
      {(about) => (
        <Show
          when={props.look === "button"}
          fallback={
            <NoticeAction onClick={() => help.ask({ ...about(), reason })}>
              Ask for help
            </NoticeAction>
          }
        >
          <Button
            variant="quiet"
            size="sm"
            type="button"
            onClick={() => help.ask({ ...about(), reason })}
          >
            Ask for help
          </Button>
        </Show>
      )}
    </Show>
  );
}
