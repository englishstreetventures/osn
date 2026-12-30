import Button, { proseLinkClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Reveal from "@cire/ui/reveal";
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  children,
  createEffect,
  createSignal,
  flush,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { CLEAR_OF_SAVE_BAR, CLEAR_OF_STUCK_STACK } from "../lib/save-bar";
import RowEnter from "./RowEnter";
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

/**
 * What puts focus and the cursor back in the field now in hand in `holder`, for
 * a caller about to take the holder off the page. Null while focus is elsewhere.
 */
export function fieldInHand(holder: HTMLElement): (() => void) | null {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || !holder.contains(field)) return null;
  const range = typedRange(field);
  return () => {
    field.focus({ preventScroll: true });
    if (range) (field as HTMLInputElement).setSelectionRange(...range);
  };
}

function lift(holder: HTMLElement): (() => void) | null {
  const field = document.activeElement;
  const restore = fieldInHand(holder);
  if (!restore || !(field instanceof HTMLElement)) return null;
  let unsaved = false;
  const keepBack = (event: Event) => {
    unsaved = true;
    event.stopImmediatePropagation();
  };
  holder.addEventListener("change", keepBack, { capture: true });
  field.blur();
  holder.removeEventListener("change", keepBack, { capture: true });
  return () => {
    restore();
    if (unsaved) commitOnLeaving(field);
  };
}

/** Panel a side column takes from its list at the least, its gap included, in
 *  rem. True from 56rem of panel until the column grows past its narrowest. */
export const BENCH_SIDE_REM = 22.5;

/** What a page may do once what is open has crossed between its two places. */
export interface Crossing {
  /** Puts focus and the cursor back in what crossed; null where they were not in it. */
  restore: (() => void) | null;
  /** The one of the two elements focus was in, if it was in either. */
  held: HTMLElement | null;
  /** Focus was in the side column, but on neither thing that crossed. */
  beside: boolean;
}

/**
 * What stands beside a list with room for it, and in the list with none. A
 * phone unfolded or a tablet turned over crosses from one to the other with a
 * form half filled, so what is open is drawn once, through a `Portal` into an
 * element of its own, and that element moves. Nothing typed, ticked or chosen
 * is copied, and so none of it can be lost.
 */
export interface SplitState {
  /** What is open stands beside the list. */
  pane: Accessor<boolean>;
  /** Draw what is open into this. */
  details: HTMLElement;
  /** Draw what the side column holds while nothing is open into this. */
  resting: HTMLElement;
}

/**
 * The two places behind a {@link Bench}, without its open row, for a page that
 * keeps that itself. Call it as the page is set up. `roomy` says whether there
 * is room for the side column.
 *
 * Crossing from one layout to the other blurs the field in hand first, with its
 * `change` held back, so half an amount is never sent. `landed` is called once
 * both elements stand in their new places, and says when focus goes back.
 */
export function createSplit(options: {
  roomy: Accessor<boolean>;
  landed: (crossing: Crossing) => void;
}): SplitState {
  const details = createHolder();
  const resting = createHolder();
  const [pane, setPane] = createSignal(untrack(options.roomy));

  const turn = (next: boolean) => {
    if (next === untrack(pane)) return;
    const at = document.activeElement;
    const held = [details, resting].find((holder) => holder.contains(at)) ?? null;
    const beside = !held && at?.closest("[data-bench-side]") != null;
    const restore = held ? lift(held) : null;
    setPane(next);
    flush();
    options.landed({ restore, held, beside });
  };
  createEffect(options.roomy, (next) => queueMicrotask(() => turn(next)));

  return { pane, details, resting };
}

/** What a {@link Bench} draws from: where things stand, and what is open. */
export interface BenchState extends SplitState {
  /** The open row's id. */
  id: Accessor<string | null>;
  /** Close what is open, and hand focus to its row. */
  close: () => void;
}

/** What is open in a planning page's list, and where it is shown. */
export interface PickState extends BenchState {
  /** Open a row, or close it if it is the open one. */
  toggle: (id: string, click: MouseEvent) => void;
  /**
   * Open a row, and take focus to it: to the control `target` names, which the
   * form marks with `data-pick-field` on it or on a box round it, else to the
   * heading, else to the row. `saved` is for the show that follows a write:
   * what was open has been stored, so `mayLeave` is not asked.
   */
  show: (id: string, target?: string, options?: { saved?: boolean }) => void;
  /** Close what is open because its row has gone. Answers whether focus was in it. */
  drop: () => boolean;
}

const rowButton = (id: string) =>
  document.querySelector<HTMLElement>(`[data-pick="${CSS.escape(id)}"]`);

const pickHeading = () =>
  document.querySelector<HTMLElement>("[data-bench-side] [data-pick-heading]");

const CONTROL = "button, input, select, textarea, a[href]";

function namedField(form: HTMLElement, target: string): HTMLElement | null {
  const marked = form.querySelector<HTMLElement>(`[data-pick-field="${CSS.escape(target)}"]`);
  return marked?.matches(CONTROL) ? marked : (marked?.querySelector<HTMLElement>(CONTROL) ?? null);
}

/** Takes focus to the heading over what is open in the side column, if there is one. */
export const focusPickHeading = () => pickHeading()?.focus();

/**
 * The state behind a {@link Bench}: one open row, and the two elements that move
 * between its places ({@link createSplit}). Call it as the page is set up.
 *
 * `leaving` is told which row is about to close, before it does, where the row
 * has to be in the list afterwards: focus goes back to it, or its details stood
 * under it. A page that keeps rows folded away opens the fold it is in.
 *
 * `mayLeave` is asked before the open row is left: by a close, by a switch to
 * another row, and by a `show` of another row. An answer of false changes
 * nothing, and moves no focus. `drop` never asks, since its row has gone.
 *
 * `roomy` is {@link createPane} unless the page says otherwise. `landing` is
 * told that the two elements have changed places, and which one focus was in,
 * before focus goes back: a page that can put away what rests decides here
 * whether it stands.
 */
export function createPick(
  options: {
    roomy?: Accessor<boolean>;
    landing?: (held: HTMLElement | null) => void;
    leaving?: (id: string) => void;
    mayLeave?: (from: string) => boolean;
  } = {},
): PickState {
  const [id, setId] = createSignal<string | null>(null);
  const { pane, details, resting } = createSplit({
    roomy: options.roomy ?? createPane(),
    landed: ({ restore, held, beside }) => {
      options.landing?.(held);
      if (restore) restore();
      else if (beside) rowButton(untrack(id) ?? "")?.focus({ preventScroll: true });
    },
  });

  const open = (next: string | null) => {
    setId(next);
    flush();
  };

  const refused = (from: string | null) => from !== null && options.mayLeave?.(from) === false;

  const close = () => {
    const from = untrack(id);
    if (refused(from)) return;
    if (from !== null) options.leaving?.(from);
    open(null);
    if (from !== null) rowButton(from)?.focus({ preventScroll: true });
  };

  return {
    id,
    pane,
    details,
    resting,
    toggle: (next, click) => {
      const from = untrack(id);
      if (from === next) return close();
      if (refused(from)) return;
      if (from !== null && !untrack(pane)) options.leaving?.(from);
      open(next);
      if (click.detail === 0) focusPickHeading();
    },
    show: (next, target, how) => {
      const from = untrack(id);
      if (from !== next && how?.saved !== true && refused(from)) return;
      open(next);
      const field = target === undefined ? null : namedField(details, target);
      (field ?? pickHeading() ?? rowButton(next))?.focus();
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
export function PickedHere(props: { pick: Pick<SplitState, "details"> }) {
  return <Held holder={props.pick.details} />;
}

/**
 * A panel of the side column: a heading, a quiet line under it, and what it
 * holds. The one that can be closed is what is open in the list.
 */
export function SidePanel(props: {
  title: JSX.Element;
  sub?: string;
  /** The heading, for a panel that hands focus to it. */
  heading?: (el: HTMLHeadingElement) => void;
  onClose?: () => void;
  children: JSX.Element;
}) {
  return (
    <div class={`${cardClass({ padding: "md" })} gap-4`}>
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h3
            ref={(el) => props.heading?.(el)}
            data-pick-heading={props.onClose ? "" : undefined}
            tabindex="-1"
            dir="auto"
            class="font-display text-text text-ui-lg leading-ui-tight rounded-ui-sm text-left font-light wrap-anywhere"
          >
            {props.title}
          </h3>
          <Show when={props.sub}>
            <p
              dir="auto"
              class="text-text-muted text-ui-sm leading-ui-snug text-left wrap-anywhere"
            >
              {props.sub}
            </p>
          </Show>
        </div>
        <Show when={props.onClose}>
          <Button variant="quiet" size="sm" type="button" onClick={() => props.onClose?.()}>
            Close
          </Button>
        </Show>
      </div>
      {props.children}
    </div>
  );
}

function SideColumn(props: { label: string; stuck: boolean; children: JSX.Element }) {
  let side!: HTMLElement;
  let inner!: HTMLDivElement;
  const [tabStop, setTabStop] = createSignal(false);
  onSettled(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() =>
      setTabStop(side.scrollHeight > side.clientHeight && inner.querySelector(CONTROL) === null),
    );
    observer.observe(side);
    observer.observe(inner);
    return () => observer.disconnect();
  });
  return (
    <aside
      ref={(el) => (side = el)}
      data-bench-side
      aria-label={props.label}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a box that scrolls and holds no control has no keyboard unless it takes focus (WCAG 2.1.1).
      tabindex={tabStop() ? "0" : undefined}
      class={[
        "rounded-ui-lg min-w-0",
        props.stuck ? "bench-pane" : `${CLEAR_OF_STUCK_STACK} ${CLEAR_OF_SAVE_BAR}`,
      ]}
    >
      <div ref={(el) => (inner = el)}>{props.children}</div>
    </aside>
  );
}

/**
 * A page's list, with a side column where there is room for one. What rests in
 * the column while nothing is open stands above the list where there is none.
 * A page whose resting part can be put away says so with `rests`.
 */
export function Bench(props: {
  pick: BenchState;
  /** The side column's name for a screen reader. */
  label: string;
  /** The open row's name, as the side column's heading. */
  title: JSX.Element;
  sub?: string;
  /** What rests is drawn above the list where there is no column. True left out. */
  rests?: boolean;
  children: JSX.Element;
}) {
  return (
    <div class="bench" data-pane={props.pick.pane() ? "" : undefined}>
      <Show when={!props.pick.pane() && (props.rests ?? true)}>
        <div data-bench-above>
          <Held holder={props.pick.resting} />
        </div>
      </Show>
      <div class="min-w-0">{props.children}</div>
      <Show when={props.pick.pane()}>
        <SideColumn label={props.label} stuck>
          <Show when={props.pick.id() !== null} fallback={<Held holder={props.pick.resting} />}>
            <SidePanel title={props.title} sub={props.sub} onClose={() => props.pick.close()}>
              <Held holder={props.pick.details} />
            </SidePanel>
          </Show>
        </SideColumn>
      </Show>
    </div>
  );
}

/**
 * A page that is read or filled in, with a side column that never holds
 * anything opened from it: beside the page where there is room, and after it
 * where there is none. Both stand in one grid and neither is moved, so a phone
 * folded or unfolded over a half-filled form cannot lose a word of it.
 */
export function BenchPage(props: {
  /** The side column's name for a screen reader. */
  label: string;
  side: JSX.Element;
  children: JSX.Element;
}) {
  const pane = createPane();
  return (
    <div
      class="bench print:[&>[data-bench-side]_section]:break-inside-avoid"
      data-pane={pane() ? "even" : undefined}
    >
      <div class={`min-w-0 ${CLEAR_OF_STUCK_STACK} ${CLEAR_OF_SAVE_BAR}`}>{props.children}</div>
      <SideColumn label={props.label} stuck={pane()}>
        {props.side}
      </SideColumn>
    </div>
  );
}

/** The heading of a card in the column beside a page. */
export const sideHeadingClass = "font-display text-text text-ui-md leading-ui-tight font-light";

/** A link on a line of its own in a card of the column beside a page. */
export const sideLinkClass = `${proseLinkClass()} text-ui-sm self-start`;

/** The heading over a card of rows, with a quiet word or a count at its end. */
export function ListHead(props: { late?: boolean; end?: JSX.Element; children: JSX.Element }) {
  const end = children(() => props.end);
  return (
    <div class="mb-2 flex items-baseline justify-between gap-3 px-1">
      <h3
        tabindex="-1"
        class={["text-ui-md rounded-ui-sm font-medium", props.late ? "text-error" : "text-text"]}
      >
        {props.children}
      </h3>
      <Show when={end()}>
        <span class="text-text-muted text-ui-sm">{end()}</span>
      </Show>
    </div>
  );
}

/**
 * A service in a card of them: its name, with a quiet line under it, above its
 * rows on a narrow list and beside them on a wide one.
 */
export function ServiceGroup(props: {
  name: string;
  /** The service's name in `undo-delete`, where one new to the list opens whole. */
  rowKey?: string;
  note?: JSX.Element;
  children: JSX.Element;
}) {
  const note = children(() => props.note);
  return (
    <RowEnter as="section" rowKey={props.rowKey} class="bench-group">
      <div class="px-4 pt-3 pb-1 @lg/list:py-3">
        <h4 class="text-text text-ui-sm leading-ui-snug font-medium">{props.name}</h4>
        <Show when={note()}>
          <p class="text-text-muted text-ui-sm leading-ui-snug">{note()}</p>
        </Show>
      </div>
      <div class="min-w-0">{props.children}</div>
    </RowEnter>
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
  /** The name is crossed out: what the row stands for is done. */
  struck?: boolean;
  /** A control before the name, such as a checkbox. */
  lead?: JSX.Element;
  /** The row's name in `undo-delete`, for a row that can be deleted. */
  undoKey?: string;
  /** A line under the name. */
  meta?: JSX.Element;
  end?: JSX.Element;
}) {
  const open = () => props.pick.id() === props.id;
  const lead = children(() => props.lead);
  const meta = children(() => props.meta);
  return (
    <RowEnter as="li" rowKey={props.undoKey}>
      <div
        class={[
          "transition-ui-colors relative flex min-h-13 items-center gap-3 px-4 py-2.5 duration-(--dur-fast) max-[20rem]:flex-wrap max-[20rem]:[&>:last-child]:ml-auto",
          open() ? "bg-brand-wash open-mark" : "hover:bg-surface/60",
        ]}
      >
        <Show when={lead()}>
          <span class="relative z-1 -my-2.5 -mr-3 -ml-4 flex self-stretch [&_label]:grow [&_label]:items-center [&_label]:pr-3 [&_label]:pl-4">
            {lead()}
          </span>
        </Show>
        <div class="min-w-0 flex-1 max-[20rem]:basis-40">
          <button
            type="button"
            data-pick={props.id}
            data-undo-key={props.undoKey}
            aria-expanded={open() ? "true" : "false"}
            dir="auto"
            onClick={(e) => props.pick.toggle(props.id, e)}
            class={[
              "text-ui-base leading-ui-snug focus-visible:after:outline-focus cursor-pointer text-left wrap-anywhere outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2",
              props.struck ? "text-text-muted line-through" : "text-text",
            ]}
          >
            {props.name}
          </button>
          <Show when={meta()}>
            <p class="text-text-muted text-ui-sm leading-ui-snug wrap-anywhere">{meta()}</p>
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
    </RowEnter>
  );
}
