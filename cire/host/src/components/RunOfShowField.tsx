import Button from "@cire/ui/button";
import { optionalLabel } from "@cire/ui/lib/optional-label";
import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  maybeTransformStyle,
  type SortableItem,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { createMemo, createSignal, createUniqueId, flush, For, Show, untrack } from "solid-js";

import { splitIso } from "../lib/event-datetime";
import {
  MAX_RUN_OF_SHOW_LABEL,
  readsAfterMidnight,
  startMinutes,
} from "../lib/event-guest-details";
import {
  type DraftEvent,
  type DraftRunOfShowItem,
  type EventPatch,
  type FieldError,
  runOfShowItem,
} from "../lib/guest-event-draft";
import { describeTimeZone } from "../lib/timezones";
import { haptic } from "../lib/touch-feedback";
import FieldErrors from "./FieldErrors";

/**
 * An event's run of show in its form: a time and a name a row, dragged or moved
 * with the arrow keys into any order, though guests read it by the clock. An
 * item just added keeps its errors to itself until focus leaves it.
 */
export default function RunOfShowField(props: {
  event: DraftEvent;
  errors: FieldError[];
  /** What is wrong with the list as a whole, said by its Add item button. */
  listErrors?: readonly string[];
  onPatch: (patch: EventPatch) => void;
}) {
  const listErrorId = createUniqueId();
  const wrongList = () => (props.listErrors?.length ?? 0) > 0;
  const items = () => props.event.runOfShow;
  const keys = createMemo(() => items().map((item) => item.key));
  const patch = (next: DraftRunOfShowItem[]) => props.onPatch({ runOfShow: next });
  const nameOf = (at: number) => items()[at]?.label.trim() || `item ${at + 1}`;

  const reorder = createSortableList({
    ids: keys,
    labelFor: (key) => nameOf(items().findIndex((item) => item.key === key)),
    noun: "item",
    onMove: (from, to) => {
      const next = [...items()];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      patch(next);
    },
    onPhase: (phase) => haptic(phase),
  });

  let root: HTMLDivElement | undefined;
  const focusIn = (selector: string, at: number) =>
    root?.querySelectorAll<HTMLElement>(selector)[at]?.focus();

  const [fresh, setFresh] = createSignal<ReadonlySet<string>>(new Set());
  const left = (key: string) => {
    if (!fresh().has(key)) return;
    const next = new Set(fresh());
    next.delete(key);
    setFresh(next);
  };

  const add = () => {
    const item = runOfShowItem(items().at(-1)?.time ?? "");
    setFresh(new Set([...fresh(), item.key]));
    patch([...items(), item]);
    flush();
    focusIn("[data-ros-name]", items().length - 1);
  };
  const update = (key: string, change: Partial<Pick<DraftRunOfShowItem, "time" | "label">>) => {
    const next = [...items()];
    const at = next.findIndex((item) => item.key === key);
    if (at === -1) return;
    next[at] = { ...next[at]!, ...change };
    patch(next);
  };
  const remove = (key: string) => {
    const at = items().findIndex((item) => item.key === key);
    left(key);
    patch(items().filter((item) => item.key !== key));
    flush();
    const grips = root?.querySelectorAll<HTMLElement>("[data-ros-grip]") ?? [];
    (grips[at] ?? grips[at - 1] ?? root?.querySelector<HTMLElement>("[data-ros-add]"))?.focus();
  };

  const start = createMemo(() => startMinutes(props.event.startAt, props.event.timezone));

  const zone = createMemo(() => {
    const name = props.event.timezone.trim();
    return name ? describeTimeZone(name, splitIso(props.event.startAt).date || null) : null;
  });

  const errorsFor = (key: string, field: "time" | "label") =>
    fresh().has(key)
      ? []
      : props.errors.filter((e) => e.item === key && e.field === field).map((e) => e.message);

  return (
    <Fieldset legend={optionalLabel("Run of show")}>
      <div ref={root} class="contents">
        <p class="font-body text-text-muted text-ui-xs leading-ui-snug">
          {zone() ? `Times are local to ${zone()}.` : "Times are the event's own."} Guests see them
          in time order from the event's start.
        </p>
        <Show when={items().length > 0}>
          <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
            <DragDropSensors />
            <ol class="m-0 flex list-none flex-col gap-2 p-0" data-testid="run-of-show">
              <SortableProvider ids={keys()}>
                <For each={items()}>
                  {(item, index) => (
                    <RunOfShowRow
                      item={item}
                      number={index() + 1}
                      afterMidnight={readsAfterMidnight(item.time, start())}
                      timeErrors={errorsFor(item.key, "time")}
                      labelErrors={errorsFor(item.key, "label")}
                      sortableItem={reorder.item(item.key, index, () => items().length)}
                      onTime={(time) => update(item.key, { time })}
                      onLabel={(label) => update(item.key, { label })}
                      onLeave={() => left(item.key)}
                      onRemove={() => remove(item.key)}
                    />
                  )}
                </For>
              </SortableProvider>
            </ol>
          </DragDropProvider>
          <p {...reorder.hintProps()}>{reorder.hintText}</p>
          <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
        </Show>
        <FieldErrors id={listErrorId} words={props.listErrors} />
        <Button
          variant="outline"
          size="sm"
          onClick={add}
          class="self-start"
          data-ros-add
          data-invalid={wrongList() ? "" : undefined}
          aria-describedby={wrongList() ? listErrorId : undefined}
        >
          Add item
        </Button>
      </div>
    </Fieldset>
  );
}

function RunOfShowRow(props: {
  item: DraftRunOfShowItem;
  number: number;
  afterMidnight: boolean;
  timeErrors: string[];
  labelErrors: string[];
  sortableItem: SortableItem;
  onTime: (time: string) => void;
  onLabel: (label: string) => void;
  onLeave: () => void;
  onRemove: () => void;
}) {
  const sortable = createSortable(untrack(() => props.item.key));
  const [dndState] = useDragDropContext()!;
  const name = () => props.item.label.trim() || `item ${props.number}`;
  const hintId = createUniqueId();

  return (
    <li
      ref={sortable.ref}
      style={maybeTransformStyle(sortable.transform())}
      class={[
        "flex flex-col gap-1",
        {
          "relative z-10": sortable.isActiveDraggable(),
          "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
            dndState.dragging() && !sortable.isActiveDraggable(),
        },
      ]}
      onFocusOut={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) props.onLeave();
      }}
    >
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center max-[20rem]:flex-wrap">
          <Button
            variant="bare"
            size="icon"
            {...sortable.dragActivators}
            {...props.sortableItem.gripProps()}
            class="cursor-grab touch-none active:cursor-grabbing"
            data-ros-grip
          >
            ⠿
          </Button>
          <span class="flex flex-col">
            <For each={[-1, 1] as const}>
              {(delta) => (
                <Button
                  variant="primary"
                  size="sm"
                  {...props.sortableItem.moveProps(delta)}
                  class="sr-only focus:not-sr-only focus:relative focus:z-20"
                >
                  {props.sortableItem.moveLabel(delta)}
                </Button>
              )}
            </For>
          </span>
        </div>
        <div class="flex min-w-34 flex-1 flex-wrap items-center gap-2 max-[20rem]:min-w-[min(100%,8.5rem)]">
          <Field
            labelHidden
            label={`Time of item ${props.number}`}
            errors={props.timeErrors}
            class="w-34"
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                aria-describedby={
                  [field["aria-describedby"], props.afterMidnight ? hintId : undefined]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                type="time"
                value={props.item.time}
                onInput={(e) => props.onTime(e.currentTarget.value)}
              />
            )}
          </Field>
          <Field
            labelHidden
            label={`Item ${props.number}`}
            errors={props.labelErrors}
            class="min-w-32 flex-1 max-[20rem]:min-w-[min(100%,8rem)]"
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                data-ros-name
                value={props.item.label}
                maxlength={MAX_RUN_OF_SHOW_LABEL}
                placeholder="Ceremony"
                onInput={(e) => props.onLabel(e.currentTarget.value)}
              />
            )}
          </Field>
        </div>
        <Button
          variant="bareDanger"
          size="icon"
          type="button"
          onClick={() => props.onRemove()}
          aria-label={`Remove ${name()}`}
        >
          ✕
        </Button>
      </div>
      <Show when={props.afterMidnight}>
        <p id={hintId} class="font-body text-text-muted text-ui-xs ml-8">
          Earlier than the start, so guests read it as after midnight.
        </p>
      </Show>
    </li>
  );
}
