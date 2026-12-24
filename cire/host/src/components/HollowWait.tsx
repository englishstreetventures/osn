import SkeletonOutline from "@cire/ui/skeleton-outline";
import type { ParentProps } from "solid-js";

import LateIn from "./LateIn";

/** One piece of a view on its way: the content's own markup, filled from a
 *  constant sample and drawn hollow, unseen for the first 300ms (`LateIn`).
 *  `says` is the status a screen reader finds; no word of it is drawn. */
export default function HollowWait(props: ParentProps<{ says: string }>) {
  return (
    <div aria-busy="true">
      <output class="sr-only">{props.says}</output>
      <LateIn>
        <SkeletonOutline>{props.children}</SkeletonOutline>
      </LateIn>
    </div>
  );
}
