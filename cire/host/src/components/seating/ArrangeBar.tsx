import Button from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { menuLabelClass, menuRowClass, menuSeparatorClass } from "@shared/ui/ui/menu-classes";
import { Popover, PopoverContent, PopoverTrigger } from "@shared/ui/ui/popover";
import type { JSX } from "@solidjs/web";
import { createSignal, For, onSettled } from "solid-js";

import type { SeatingTableKind } from "../../lib/seating-api";
import {
  BULK_MOST,
  bulkCount,
  type FeatureKind,
  MAX_TABLE_CAPACITY,
} from "../../lib/seating-arrange";
import type { ArrangeController } from "../../lib/seating-arrange-controller";
import { IconButton } from "../ActionTip";
import { ChevronDown, Plus, Redo2, Undo2 } from "../icons";

/** Something the Add menu adds. */
export type AddKind = SeatingTableKind | FeatureKind;

const TABLE_ROWS: ReadonlyArray<[SeatingTableKind, string]> = [
  ["round", "Round table"],
  ["long", "Long table"],
  ["top", "Top table"],
];

const ROOM_ROWS: ReadonlyArray<[FeatureKind, string]> = [
  ["dance", "Dance floor"],
  ["stage", "Stage"],
  ["bar", "Bar"],
  ["doors", "Doors"],
];

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function Glyph(props: { kind: AddKind }): JSX.Element {
  const glyphs = {
    round: (
      <>
        <circle cx="11" cy="11" r="5" fill="none" stroke="currentColor" />
        <g fill="currentColor">
          <circle cx="11" cy="3" r="1.6" />
          <circle cx="11" cy="19" r="1.6" />
          <circle cx="3" cy="11" r="1.6" />
          <circle cx="19" cy="11" r="1.6" />
        </g>
      </>
    ),
    long: (
      <>
        <rect x="3" y="8" width="16" height="6" rx="1" fill="none" stroke="currentColor" />
        <g fill="currentColor">
          <circle cx="6" cy="4.5" r="1.4" />
          <circle cx="11" cy="4.5" r="1.4" />
          <circle cx="16" cy="4.5" r="1.4" />
          <circle cx="6" cy="17.5" r="1.4" />
          <circle cx="11" cy="17.5" r="1.4" />
          <circle cx="16" cy="17.5" r="1.4" />
        </g>
      </>
    ),
    top: (
      <>
        <rect x="2" y="11" width="18" height="5" rx="1" fill="none" stroke="currentColor" />
        <g fill="currentColor">
          <circle cx="5" cy="7" r="1.4" />
          <circle cx="9" cy="7" r="1.4" />
          <circle cx="13" cy="7" r="1.4" />
          <circle cx="17" cy="7" r="1.4" />
        </g>
      </>
    ),
    dance: (
      <>
        <rect x="3" y="3" width="16" height="16" fill="none" stroke="currentColor" />
        <path d="M3 11h16M11 3v16" stroke="currentColor" opacity=".5" />
      </>
    ),
    stage: <rect x="2" y="6" width="18" height="10" fill="none" stroke="currentColor" />,
    bar: <rect x="3" y="9" width="16" height="4" fill="none" stroke="currentColor" />,
    doors: <path d="M3 18h16M7 18a8 8 0 0 1 8-8" fill="none" stroke="currentColor" />,
  } satisfies Record<AddKind, JSX.Element>;
  return (
    <svg viewBox="0 0 22 22" class="text-text-muted size-5 shrink-0" aria-hidden="true">
      {glyphs[props.kind]}
    </svg>
  );
}

const ROW = `${menuRowClass("accent")} text-left`;
const GROUP = menuLabelClass("accent", "eyebrow");
const RULE = menuSeparatorClass("accent");

const highlight = {
  onPointerEnter: (event: PointerEvent) =>
    (event.currentTarget as HTMLElement).setAttribute("data-highlighted", ""),
  onPointerLeave: (event: PointerEvent) =>
    (event.currentTarget as HTMLElement).removeAttribute("data-highlighted"),
  onFocus: (event: FocusEvent) =>
    (event.currentTarget as HTMLElement).setAttribute("data-highlighted", ""),
  onBlur: (event: FocusEvent) =>
    (event.currentTarget as HTMLElement).removeAttribute("data-highlighted"),
};

const clampInt = (raw: string, low: number, high: number, fallback: number) => {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && raw.trim() !== "" ? Math.min(high, Math.max(low, n)) : fallback;
};

/**
 * Arrange room's bar, at the top of the floor's card: Add, a popover of the
 * three table shapes, the four room features, and a row that adds several
 * round tables at once; then Undo and Redo, each enabled only while it has a
 * step to take.
 */
export default function ArrangeBar(props: {
  controller: ArrangeController;
  /** Tables in the plan now, which caps a bulk add. */
  tableCount: number;
  onAdd: (kind: AddKind) => void;
  onAddMany: (count: number, capacity: number) => void;
  onUndo: () => void;
  onRedo: () => void;
}): JSX.Element {
  const [open, setOpen] = createSignal(false);
  const [asked, setAsked] = createSignal("6");
  const [chairs, setChairs] = createSignal("10");
  const [steps, setSteps] = createSignal({ undo: false, redo: false });
  let panel: HTMLDivElement | undefined;

  const read = () =>
    setSteps({ undo: props.controller.canUndo(), redo: props.controller.canRedo() });
  onSettled(() => {
    read();
    const stop = props.controller.subscribe(read);
    return () => {
      stop();
    };
  });

  const count = () => bulkCount(clampInt(asked(), 1, BULK_MOST, 1), props.tableCount);
  const capacity = () => clampInt(chairs(), 1, MAX_TABLE_CAPACITY, 10);

  const add = (kind: AddKind) => {
    setOpen(false);
    props.onAdd(kind);
  };

  const addMany = () => {
    if (count() === 0) return;
    setOpen(false);
    props.onAddMany(count(), capacity());
  };

  const onRowKey: JSX.EventHandler<HTMLDivElement, KeyboardEvent> = (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !panel) return;
    const rows = [...panel.querySelectorAll<HTMLButtonElement>("[data-add]")];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    rows[(at + step + rows.length) % rows.length]?.focus();
  };

  return (
    <div class="flex flex-wrap items-center gap-2" data-arrange-bar>
      <Popover open={open()} onOpenChange={(next) => setOpen(next)}>
        <PopoverTrigger render={(attrs) => <Button variant="outline" size="sm" {...attrs} />}>
          <Plus aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
          Add
          <ChevronDown aria-hidden="true" strokeWidth={1.75} class="size-3" />
        </PopoverTrigger>
        <PopoverContent
          ref={panel}
          side="bottom"
          align="start"
          sideOffset={6}
          initialFocus="auto"
          focusRing={false}
          motion="menu-pop"
          variant="accent"
          padding="tight"
          aria-label="Add to the room"
          class="flex w-75 flex-col"
          onKeyDown={onRowKey}
        >
          <fieldset class="m-0 flex min-w-0 flex-col border-0 p-0">
            <legend class={GROUP}>Tables</legend>
            <For each={TABLE_ROWS}>
              {([kind, label]) => (
                <button
                  type="button"
                  class={ROW}
                  data-add={kind}
                  {...highlight}
                  onClick={() => add(kind)}
                >
                  <Glyph kind={kind} />
                  {label}
                </button>
              )}
            </For>
          </fieldset>
          <div class={RULE} />
          <fieldset class="m-0 flex min-w-0 flex-col border-0 p-0">
            <legend class={GROUP}>Room</legend>
            <For each={ROOM_ROWS}>
              {([kind, label]) => (
                <button
                  type="button"
                  class={ROW}
                  data-add={kind}
                  {...highlight}
                  onClick={() => add(kind)}
                >
                  <Glyph kind={kind} />
                  {label}
                </button>
              )}
            </For>
          </fieldset>
          <div class={RULE} />
          <fieldset class="m-0 flex min-w-0 flex-col border-0 p-0">
            <legend class={GROUP}>Several at once</legend>
            <div class="font-body text-text-muted text-ui-sm flex flex-wrap items-center gap-1.5 px-3 pt-1 pb-2">
              <Field label="How many round tables" labelHidden class="contents">
                {(field) => (
                  <Input
                    {...field}
                    size="form-compact"
                    type="number"
                    min="1"
                    max={String(BULK_MOST)}
                    inputmode="numeric"
                    value={asked()}
                    onInput={(e) => setAsked(e.currentTarget.value)}
                    class="w-14"
                  />
                )}
              </Field>
              <span>rounds of</span>
              <Field label="Chairs at each" labelHidden class="contents">
                {(field) => (
                  <Input
                    {...field}
                    size="form-compact"
                    type="number"
                    min="1"
                    max={String(MAX_TABLE_CAPACITY)}
                    inputmode="numeric"
                    value={chairs()}
                    onInput={(e) => setChairs(e.currentTarget.value)}
                    class="w-14"
                  />
                )}
              </Field>
              <Button
                variant="outline"
                size="sm"
                class="ml-auto"
                aria-disabled={count() === 0 ? "true" : undefined}
                onClick={addMany}
              >
                {count() === 0
                  ? "The plan is full"
                  : `Add ${count()} ${count() === 1 ? "round" : "rounds"} of ${capacity()}`}
              </Button>
            </div>
          </fieldset>
        </PopoverContent>
      </Popover>
      <span class="bg-border mx-0.5 h-4.5 w-px" aria-hidden="true" />
      <IconButton
        variant="bar"
        size="icon"
        label="Undo"
        aria-keyshortcuts={IS_MAC ? "Meta+Z" : "Control+Z"}
        disabled={!steps().undo}
        onClick={() => props.onUndo()}
      >
        <Undo2 aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
      </IconButton>
      <IconButton
        variant="bar"
        size="icon"
        label="Redo"
        aria-keyshortcuts={IS_MAC ? "Meta+Shift+Z" : "Control+Shift+Z"}
        disabled={!steps().redo}
        onClick={() => props.onRedo()}
      >
        <Redo2 aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
      </IconButton>
    </div>
  );
}
