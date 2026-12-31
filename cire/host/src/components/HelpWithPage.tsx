import Button from "@cire/ui/button";
import type { SupportReason } from "@cire/ui/lib/support-requests";
import { NoticeAction } from "@shared/ui/ui/notice";
import { type ParentProps, Show } from "solid-js";

import { type HostHelp, useHelp, useHelpPlace } from "../lib/help";
import { CLEAR_OF_SAVE_BAR, CLEAR_OF_STUCK_STACK } from "../lib/save-bar";

function Warms(props: ParentProps<{ help: HostHelp }>) {
  const warm = () => props.help.warm();
  return (
    <span class="contents" onPointerEnter={warm} onFocusIn={warm}>
      {props.children}
    </span>
  );
}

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
          class={`border-border mt-10 flex border-t pt-4 print:hidden ${CLEAR_OF_STUCK_STACK} ${CLEAR_OF_SAVE_BAR}`}
        >
          <Warms help={help}>
            <Button variant="quiet" size="sm" type="button" onClick={() => help.ask(about())}>
              Help with this page
            </Button>
          </Warms>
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
        <Warms help={help}>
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
        </Warms>
      )}
    </Show>
  );
}
