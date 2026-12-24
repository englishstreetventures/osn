import LateIn from "@cire/ui/late-in";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import type { ParentProps } from "solid-js";

/** One piece of a view on its way: the content's own markup, filled from a
 *  sample or from what is known already, and drawn hollow, unseen for the first 300ms (`LateIn`).
 *  `says` is the status a screen reader finds; no word of it is drawn. */
export default function HollowWait(props: ParentProps<{ says: string }>) {
  return (
    <div>
      <output class="sr-only">{props.says}</output>
      <div aria-busy="true">
        <LateIn>
          <SkeletonOutline>{props.children}</SkeletonOutline>
        </LateIn>
      </div>
    </div>
  );
}
