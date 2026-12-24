import type { ParentProps } from "solid-js";

import { joinWait } from "./lib/one-wait";

/** Keeps a placeholder unseen for the first 300ms of a wait, its room held, so
 *  a quick load draws nothing. Placeholders that follow each other share one
 *  wait (`joinWait`). The app imports `@cire/ui/late-in.css`, which holds the utility. */
export default function LateIn(props: ParentProps) {
  const waited = joinWait();
  return (
    <div class="late-in" style={{ "--waited": `${Math.round(waited)}ms` }}>
      {props.children}
    </div>
  );
}
