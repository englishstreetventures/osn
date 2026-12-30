import Reveal from "@cire/ui/reveal";
import { dynamic, type JSX } from "@solidjs/web";

import { ChevronDown } from "./icons";

/** The arrow of a line that opens: down while it is open, along the line while it is shut. */
export function FoldArrow(props: { open: boolean }) {
  return (
    <span class="text-text-muted flex shrink-0">
      <ChevronDown
        aria-hidden="true"
        class={`size-4 transition-transform duration-(--dur-base) ease-(--ease-in-out) ${props.open ? "" : "-rotate-90"}`}
      />
    </span>
  );
}

/**
 * Rows folded away behind their heading, which says who is in there and how
 * many. A page that keeps a row open in place holds its fold open with it.
 */
export default function Fold(props: {
  /** The fold's own name, for the page that opens it: `data-fold`. */
  id: string;
  /** The heading's level, one under the heading it stands beneath. */
  as: "h4" | "h5";
  name: string;
  /** The names inside, in one line while it is shut. */
  preview: string;
  count: number;
  /** What the count is of, heard and not shown: "to do". */
  counts: string;
  open: boolean;
  onToggle: () => void;
  children: JSX.Element;
}) {
  const Heading = dynamic(() => props.as);
  return (
    <section class="border-border/60 border-t first:border-t-0">
      <Heading>
        <button
          type="button"
          data-fold={props.id}
          aria-expanded={props.open ? "true" : "false"}
          onClick={() => props.onToggle()}
          class="hover:bg-surface/60 focus-visible:outline-focus transition-ui-colors flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left duration-(--dur-fast) focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          <FoldArrow open={props.open} />
          <span class="text-text text-ui-base min-w-20 shrink-0 max-[20rem]:min-w-0">
            {props.name}
          </span>{" "}
          <span
            aria-hidden="true"
            dir="auto"
            class="text-text-muted text-ui-sm min-w-0 flex-1 truncate text-left max-[20rem]:hidden"
          >
            {props.open ? "" : props.preview}
          </span>{" "}
          <span class="text-text-muted text-ui-sm ml-auto tabular-nums">
            {props.count}
            <span class="sr-only"> {props.counts}</span>
          </span>
        </button>
      </Heading>
      <Reveal when={props.open}>
        <div class="border-border/60 border-t">{props.children}</div>
      </Reveal>
    </section>
  );
}
