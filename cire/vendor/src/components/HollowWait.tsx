import LateIn from "@cire/ui/late-in";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import type { ParentProps } from "solid-js";

/**
 * Content on its way: the content's own markup, filled from a sample and drawn
 * hollow, unseen for the first 300ms (`LateIn`). `says` is the status a screen
 * reader finds; no word of it is drawn. The host portal's waits take the same
 * shape (host `DESIGN.md` §4).
 */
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
