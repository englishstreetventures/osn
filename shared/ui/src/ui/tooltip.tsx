import { Tooltip as KobalteTooltip } from "@kobalte/core/tooltip";
import { batch, createSignal, splitProps, type JSX } from "solid-js";

import type { SafeProps } from "./props";

function TriggerSpan(props: SafeProps<"span"> & { type?: string }) {
  const [, rest] = splitProps(props, ["type", "aria-describedby"]);
  return <span {...rest} />;
}

const OPEN_DELAY = 400;

const CLOSE_DELAY = 0;

const SKIP_DELAY = 300;

interface TooltipProps {
  /**
   * The explanation. A screen reader gets it once, as hidden text after the
   * children; a mouse user sees it in a panel on hover. One string feeds both,
   * so neither copy can drift from the other.
   */
  text: string;
  /** What the pointer rests on: a badge, a glyph. Passive, never a control. */
  children: JSX.Element;
}

/**
 * A short label that explains itself on hover.
 *
 * The panel is for the eye only. It is `aria-hidden`, and nothing points at it,
 * because the same words already sit in the trigger as `sr-only` text. The
 * hidden copy is `normal-case`, because a trigger inside an `uppercase` run
 * would otherwise pass the transform to a screen reader as capitals.
 *
 * Hover only. The trigger is not focusable, so it adds no tab stop, and Kobalte
 * ignores touch, so keyboard and touch users never see the panel. Use it where
 * the explanation is a convenience; an explanation a reader needs belongs in
 * visible text.
 *
 * The panel portals to `<body>`. Inside a modal `<dialog>` that paints under
 * the top layer, so this is not for a trigger inside a `Modal`.
 *
 * ## Timing and motion
 *
 * A panel opens {@link OPEN_DELAY}ms after the pointer arrives, grows from the
 * label with a fade and the shared entry scale, and goes the moment the pointer
 * leaves, with no exit. Moving from one label to the next within
 * {@link SKIP_DELAY}ms of a panel closing opens the next at once, and that
 * panel does not animate: a row of badges read one after another shows each
 * explanation in place rather than replaying the entry on every one.
 *
 * Kobalte opens those at once but gives the panel nothing to say so, and its
 * warm-up state is shared by every Kobalte tooltip on the page, cire's sidebar
 * ones included. So the open is measured instead: an open that lands sooner
 * than half the delay after the pointer arrived is an instant one. Kobalte's
 * delayed open is a timer of the full delay, never early, so half of it parts
 * the two with room for timer jitter. The root is controlled, so the panel
 * mounts once with `data-instant` already on it.
 *
 * Reduced motion needs nothing here: `tokens.css` switches `animate-in` off
 * for the whole page.
 */
export function Tooltip(props: TooltipProps) {
  const [open, setOpen] = createSignal(false);
  const [instant, setInstant] = createSignal(false);
  let arrivedAt = Number.NEGATIVE_INFINITY;
  const onOpenChange = (next: boolean) =>
    batch(() => {
      setInstant(next && performance.now() - arrivedAt < OPEN_DELAY / 2);
      setOpen(next);
    });
  return (
    <KobalteTooltip
      placement="top"
      gutter={4}
      openDelay={OPEN_DELAY}
      closeDelay={CLOSE_DELAY}
      skipDelayDuration={SKIP_DELAY}
      open={open()}
      onOpenChange={onOpenChange}
    >
      <KobalteTooltip.Trigger
        as={TriggerSpan}
        class="base:inline-block"
        onPointerEnter={() => (arrivedAt = performance.now())}
      >
        {props.children}
        <span class="base:sr-only base:normal-case">{props.text}</span>
      </KobalteTooltip.Trigger>
      <KobalteTooltip.Portal>
        <KobalteTooltip.Content
          aria-hidden="true"
          data-instant={instant() ? "" : undefined}
          class="base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:z-50 base:max-w-ui-xs base:rounded-ui-md base:border base:px-2 base:py-1 base:text-ui-xs base:leading-ui-snug base:shadow-md base:origin-(--kb-popper-content-transform-origin) base:data-[expanded]:not-data-[instant]:animate-in base:data-[expanded]:fade-in-0 base:data-[expanded]:zoom-in"
        >
          {props.text}
        </KobalteTooltip.Content>
      </KobalteTooltip.Portal>
    </KobalteTooltip>
  );
}
