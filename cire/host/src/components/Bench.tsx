import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Reveal from "@cire/ui/reveal";
import type { JSX } from "@solidjs/web";
import { type Accessor, createEffect, createSignal, flush, Show, untrack } from "solid-js";

import { isReturning, returned } from "../lib/undo-delete";
import { createPane } from "./ViewBar";

const createHolder = (): HTMLElement => document.createElement("div");

function Held(props: { holder: HTMLElement }) {
  return <div ref={(el) => el.append(props.holder)} />;
}

const typedRange = (el: HTMLElement) => {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return null;
  return el.selectionStart === null ? null : ([el.selectionStart, el.selectionEnd] as const);
};

function commitOnLeaving(field: HTMLElement) {
  const settled = new AbortController();
  field.addEventListener("change", () => settled.abort(), { signal: settled.signal });
  field.addEventListener(
    "blur",
    () => {
      settled.abort();
      field.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { signal: settled.signal },
  );
}

function lift(holder: HTMLElement, field: HTMLElement): () => void {
  const range = typedRange(field);
  let unsaved = false;
  const keepBack = (event: Event) => {
    unsaved = true;
    event.stopImmediatePropagation();
  };
  holder.addEventListener("change", keepBack, { capture: true });
  field.blur();
  holder.removeEventListener("change", keepBack, { capture: true });
  return () => {
    field.focus({ preventScroll: true });
    if (range) (field as HTMLInputElement).setSelectionRange(...range);
    if (unsaved) commitOnLeaving(field);
  };
}

/**
 * What is open in a planning page's list, and where it is shown: in a side
 * column with room beside the list, under its row with none. A phone unfolded
 * or a tablet turned over crosses from one to the other with a form half
 * filled, so what is open is drawn once, through a `Portal` into an element of
 * its own, and that element moves. Nothing typed, ticked or chosen is copied,
 * and so none of it can be lost.
 */
export interface PickState {
  /** The open row's id. */
  id: Accessor<string | null>;
  /** What is open stands beside the list. */
  pane: Accessor<boolean>;
  /** Draw what is open into this. */
  details: HTMLElement;
  /** Draw what the side column holds while nothing is open into this. */
  resting: HTMLElement;
  /** Open a row, or close it if it is the open one. */
  toggle: (id: string, click: MouseEvent) => void;
  /** Open a row that a write has just made, and take focus to it. */
  show: (id: string) => void;
  /** Close what is open, and hand focus to its row. */
  close: () => void;
  /** Close what is open because its row has gone. Answers whether focus was in it. */
  drop: () => boolean;
}

const rowButton = (id: string) =>
  document.querySelector<HTMLElement>(`[data-pick="${CSS.escape(id)}"]`);

const pickHeading = () => document.querySelector<HTMLElement>("[data-pick-heading]");

/**
 * The state behind a {@link Bench}: one open row, and the two elements that move
 * between its places. Call it as the page is set up.
 *
 * Crossing from one layout to the other blurs the field in hand first, with its
 * `change` held back, so half an amount is never sent. Focus and the cursor are
 * put back after, and the `change` is sent when the field is really left.
 */
export function createPick(): PickState {
  const roomy = createPane();
  const details = createHolder();
  const resting = createHolder();
  const [id, setId] = createSignal<string | null>(null);
  const [pane, setPane] = createSignal(untrack(roomy));

  const turn = (next: boolean) => {
    if (next === untrack(pane)) return;
    const at = document.activeElement;
    const holder = [details, resting].find((held) => held.contains(at));
    const beside = at?.closest("[data-bench-side]") != null;
    const settle = holder && at instanceof HTMLElement ? lift(holder, at) : null;
    setPane(next);
    flush();
    if (settle) settle();
    else if (beside) rowButton(untrack(id) ?? "")?.focus({ preventScroll: true });
  };
  createEffect(roomy, (next) => queueMicrotask(() => turn(next)));

  const open = (next: string | null) => {
    setId(next);
    flush();
  };

  const close = () => {
    const from = untrack(id);
    open(null);
    if (from !== null) rowButton(from)?.focus({ preventScroll: true });
  };

  return {
    id,
    pane,
    details,
    resting,
    toggle: (next, click) => {
      if (untrack(id) === next) return close();
      open(next);
      if (click.detail === 0) pickHeading()?.focus();
    },
    show: (next) => {
      open(next);
      (pickHeading() ?? rowButton(next))?.focus();
    },
    close,
    drop: () => {
      const at = document.activeElement;
      const held = details.contains(at) || at?.closest("[data-bench-side]") != null;
      open(null);
      return held;
    },
  };
}

/** What is open, drawn here: for a form with no row of its own to open under. */
export function PickedHere(props: { pick: PickState }) {
  return <Held holder={props.pick.details} />;
}

/** The box of a side column's panel. */
export const SIDE_PANEL = `${cardClass({ padding: "md" })} gap-4`;

/**
 * A page's list, with a side column where there is room for one. What rests in
 * the column while nothing is open stands above the list where there is none.
 */
export function Bench(props: {
  pick: PickState;
  /** The side column's name for a screen reader. */
  label: string;
  /** The open row's name, as the side column's heading. */
  title: JSX.Element;
  sub?: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <div class="bench" data-pane={props.pick.pane() ? "" : undefined}>
      <Show when={!props.pick.pane()}>
        <Held holder={props.pick.resting} />
      </Show>
      <div class="min-w-0">{props.children}</div>
      <Show when={props.pick.pane()}>
        <aside data-bench-side aria-label={props.label} class="bench-pane min-w-0">
          <Show when={props.pick.id() !== null} fallback={<Held holder={props.pick.resting} />}>
            <div class={SIDE_PANEL}>
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <h3
                    data-pick-heading
                    tabindex="-1"
                    class="font-display text-text text-ui-lg leading-ui-tight focus-visible:outline-focus rounded-ui-sm font-light wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    {props.title}
                  </h3>
                  <Show when={props.sub}>
                    <p class="text-text-muted text-ui-sm leading-ui-snug">{props.sub}</p>
                  </Show>
                </div>
                <Button variant="quiet" size="sm" type="button" onClick={() => props.pick.close()}>
                  Close
                </Button>
              </div>
              <Held holder={props.pick.details} />
            </div>
          </Show>
        </aside>
      </Show>
    </div>
  );
}

/**
 * A row that opens. The whole row is the press, through its name's button; what
 * it opens stands under it when there is no side column.
 */
export function PickRow(props: {
  id: string;
  pick: PickState;
  name: string;
  /** The row's name in `undo-delete`, for a row that can be deleted. */
  undoKey?: string;
  /** A line under the name. */
  meta?: JSX.Element;
  end?: JSX.Element;
}) {
  const open = () => props.pick.id() === props.id;
  const returning = () => props.undoKey !== undefined && isReturning(props.undoKey);
  return (
    <li
      class={["border-border/60 border-t first:border-t-0", { "row-return": returning() }]}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && props.undoKey !== undefined) returned(props.undoKey);
      }}
    >
      <div
        class={[
          "transition-ui-colors relative flex min-h-13 items-center gap-3 px-4 py-2.5 duration-(--dur-fast)",
          open() ? "bg-brand-wash" : "hover:bg-surface/60",
        ]}
      >
        <div class="min-w-0 flex-1">
          <button
            type="button"
            data-pick={props.id}
            data-undo-key={props.undoKey}
            aria-expanded={open() ? "true" : "false"}
            onClick={(e) => props.pick.toggle(props.id, e)}
            class="text-text text-ui-base leading-ui-snug focus-visible:after:outline-focus cursor-pointer text-left wrap-anywhere outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
          >
            {props.name}
          </button>
          <Show when={props.meta}>
            <p class="text-text-muted text-ui-sm leading-ui-snug wrap-anywhere">{props.meta}</p>
          </Show>
        </div>
        {props.end}
      </div>
      <div class="px-4">
        <Reveal when={!props.pick.pane() && open()}>
          <div class="py-4">
            <Held holder={props.pick.details} />
          </div>
        </Reveal>
      </div>
    </li>
  );
}
