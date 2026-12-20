import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Switch } from "@shared/ui/ui/switch";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, Match, Show, Switch as Choose } from "solid-js";

import type {
  SeatingFeature,
  SeatingRoom,
  SeatingTable,
  SeatingTableKind,
} from "../../lib/seating-api";
import {
  FEATURE_DEFAULTS,
  MAX_ROOM_CM,
  MAX_TABLE_CAPACITY,
  MIN_FEATURE_CM,
  MIN_ROOM_CM,
  TURN_DEG,
} from "../../lib/seating-arrange";
import { roomSize } from "../../lib/seating-floor";
import { Minus, Plus, RotateCcw, RotateCw } from "../icons";

/** What the inspector shows: a table, a feature, or, with nothing chosen, the room. */
export type InspectorSelection =
  | { type: "table"; table: SeatingTable; seated: number }
  | { type: "feature"; feature: SeatingFeature };

const KIND_LABEL = {
  round: "Round table",
  long: "Long table",
  top: "Top table",
} as const satisfies Record<SeatingTableKind, string>;

const RATIOS = ["1:1", "4:3", "3:2", "16:9", "2:1"] as const;

const metres = (cm: number) => String(Number((cm / 100).toFixed(2)));

function centimetres(raw: string, low: number, high: number): number | null {
  const m = Number(raw.replace(",", "."));
  if (raw.trim() === "" || !Number.isFinite(m)) return null;
  return Math.min(high, Math.max(low, Math.round(m * 100)));
}

const NOTE = "font-body text-text-muted text-ui-xs leading-ui-normal";

function Stepper(props: {
  label: string;
  value: string;
  less: { label: string; icon: JSX.Element; disabled?: boolean; onClick: () => void };
  more: { label: string; icon: JSX.Element; disabled?: boolean; onClick: () => void };
}): JSX.Element {
  const id = createUniqueId();
  const button =
    "text-text-muted hover:text-gold-ink grid h-8 w-9 place-items-center rounded-ui-pill outline-none transition-[color,scale] duration-(--dur-fast) ease-(--ease-out) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus enabled:active:scale-94 disabled:cursor-default disabled:opacity-35 motion-reduce:transition-none";
  return (
    <div class="flex flex-col gap-1.5">
      <span id={id} class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">
        {props.label}
      </span>
      <div
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset's legend cannot sit above a pill row in flex; the group is named by the label above it
        role="group"
        aria-labelledby={id}
        class="border-border-strong rounded-ui-pill flex h-8.5 w-max items-center border bg-(--pill-ground)"
      >
        <button
          type="button"
          class={button}
          aria-label={props.less.label}
          disabled={props.less.disabled}
          onClick={() => props.less.onClick()}
        >
          {props.less.icon}
        </button>
        <output class="font-body text-text text-ui-sm min-w-13 text-center" data-numeric>
          {props.value}
        </output>
        <button
          type="button"
          class={button}
          aria-label={props.more.label}
          disabled={props.more.disabled}
          onClick={() => props.more.onClick()}
        >
          {props.more.icon}
        </button>
      </div>
    </div>
  );
}

function MetresField(props: {
  label: string;
  cm: number;
  low: number;
  high: number;
  step: string;
  onSave: (cm: number) => void;
}): JSX.Element {
  return (
    <Field
      label={
        <>
          {props.label}
          <span class="sr-only"> in metres</span>
        </>
      }
    >
      {(field) => (
        <span class="flex items-center gap-2">
          <Input
            size="form"
            {...field}
            type="number"
            inputmode="decimal"
            min={metres(props.low)}
            max={metres(props.high)}
            step={props.step}
            value={metres(props.cm)}
            class="min-w-0 flex-1"
            onChange={(e) => {
              const cm = centimetres(e.currentTarget.value, props.low, props.high);
              if (cm === null || cm === props.cm) {
                e.currentTarget.value = metres(props.cm);
                return;
              }
              props.onSave(cm);
            }}
          />
          <span class="font-body text-text-muted text-ui-sm" aria-hidden="true">
            m
          </span>
        </span>
      )}
    </Field>
  );
}

function TurnRow(props: { rotation: number; onTurn: (by: number) => void }): JSX.Element {
  return (
    <Stepper
      label="Turn"
      value={`${props.rotation}°`}
      less={{
        label: `Turn left ${TURN_DEG}°`,
        icon: <RotateCcw aria-hidden="true" strokeWidth={2} class="size-3.75" />,
        onClick: () => props.onTurn(-TURN_DEG),
      }}
      more={{
        label: `Turn right ${TURN_DEG}°`,
        icon: <RotateCw aria-hidden="true" strokeWidth={2} class="size-3.75" />,
        onClick: () => props.onTurn(TURN_DEG),
      }}
    />
  );
}

function NameField(props: { name: string; onSave: (name: string) => void }): JSX.Element {
  return (
    <Field label="Name">
      {(field) => (
        <Input
          size="form"
          {...field}
          value={props.name}
          maxlength={80}
          autocomplete="off"
          onChange={(e) => {
            const name = e.currentTarget.value.trim();
            if (!name || name === props.name) {
              e.currentTarget.value = props.name;
              return;
            }
            props.onSave(name);
          }}
        />
      )}
    </Field>
  );
}

/**
 * Arrange room's card under the floor, in FloorPanel's place. A table: its
 * name, a chairs stepper, a turn stepper, Duplicate and Delete. A feature:
 * its name, its width and length in metres, a turn stepper and Delete. With
 * nothing chosen, the room: a Real size switch, then its width and length, or
 * the ratio strip for a room drawn by its shape.
 */
export default function FloorInspector(props: {
  selection: InspectorSelection | null;
  room: SeatingRoom;
  onDone: () => void;
  onTurn: (by: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Renames the table or changes its chairs, as List does. */
  onSaveTable: (patch: { name: string; capacity: number }) => Promise<boolean>;
  onRenameFeature: (name: string) => void;
  onResize: (size: { widthCm: number; lengthCm: number }) => void;
  onRoom: (to: SeatingRoom) => void;
}): JSX.Element {
  const heading = createUniqueId();
  const [saving, setSaving] = createSignal(false);
  const real = () => props.room.widthCm !== null && props.room.lengthCm !== null;

  async function saveTable(table: SeatingTable, patch: { name?: string; capacity?: number }) {
    if (saving()) return;
    setSaving(true);
    try {
      await props.onSaveTable({
        name: patch.name ?? table.name,
        capacity: patch.capacity ?? table.capacity,
      });
    } finally {
      setSaving(false);
    }
  }

  const label = () => {
    const chosen = props.selection;
    if (!chosen) return "Room settings";
    return `${chosen.type === "table" ? chosen.table.name : chosen.feature.name} settings`;
  };

  const header = (title: string, done: boolean) => (
    <header class="flex flex-wrap items-baseline justify-between gap-2">
      <Eyebrow as="h3" id={heading} tone="muted">
        {title}
      </Eyebrow>
      <Show when={done}>
        <Button variant="quiet" size="sm" onClick={() => props.onDone()}>
          Done
        </Button>
      </Show>
    </header>
  );

  return (
    <section
      class={`${cardClass({ padding: "sm" })} gap-3.5`}
      aria-label={label()}
      data-floor-inspector
    >
      <Choose>
        <Match when={props.selection?.type === "table" ? props.selection : null}>
          {(chosen) => {
            const table = () => chosen().table;
            const full = () => chosen().seated >= table().capacity;
            return (
              <>
                {header(KIND_LABEL[table().kind], true)}
                <NameField
                  name={table().name}
                  onSave={(name) => void saveTable(table(), { name })}
                />
                <div class="flex flex-col gap-1.5">
                  <Stepper
                    label="Chairs"
                    value={String(table().capacity)}
                    less={{
                      label: "One chair fewer",
                      icon: <Minus aria-hidden="true" strokeWidth={2.2} class="size-3.75" />,
                      disabled: full() || table().capacity <= 1,
                      onClick: () => void saveTable(table(), { capacity: table().capacity - 1 }),
                    }}
                    more={{
                      label: "One chair more",
                      icon: <Plus aria-hidden="true" strokeWidth={2.2} class="size-3.75" />,
                      disabled: table().capacity >= MAX_TABLE_CAPACITY,
                      onClick: () => void saveTable(table(), { capacity: table().capacity + 1 }),
                    }}
                  />
                  <p class={NOTE} data-numeric>
                    {`${chosen().seated} of ${table().capacity} chairs taken.${full() ? " Move someone before removing one." : ""}`}
                  </p>
                </div>
                <TurnRow rotation={table().rotation} onTurn={props.onTurn} />
                <div class="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => props.onDuplicate()}>
                    Duplicate
                  </Button>
                  <Button variant="quietDanger" size="sm" onClick={() => props.onDelete()}>
                    Delete
                  </Button>
                </div>
              </>
            );
          }}
        </Match>
        <Match when={props.selection?.type === "feature" ? props.selection : null}>
          {(chosen) => {
            const feature = () => chosen().feature;
            return (
              <>
                {header(FEATURE_DEFAULTS[feature().kind].name, true)}
                <NameField name={feature().name} onSave={(name) => props.onRenameFeature(name)} />
                <div class="grid grid-cols-2 gap-2">
                  <MetresField
                    label="Width"
                    cm={feature().widthCm}
                    low={MIN_FEATURE_CM}
                    high={MAX_ROOM_CM}
                    step="0.1"
                    onSave={(widthCm) => props.onResize({ widthCm, lengthCm: feature().lengthCm })}
                  />
                  <MetresField
                    label="Length"
                    cm={feature().lengthCm}
                    low={MIN_FEATURE_CM}
                    high={MAX_ROOM_CM}
                    step="0.1"
                    onSave={(lengthCm) => props.onResize({ widthCm: feature().widthCm, lengthCm })}
                  />
                </div>
                <TurnRow rotation={feature().rotation} onTurn={props.onTurn} />
                <div class="flex flex-wrap gap-2">
                  <Button variant="quietDanger" size="sm" onClick={() => props.onDelete()}>
                    Delete
                  </Button>
                </div>
              </>
            );
          }}
        </Match>
        <Match when={props.selection === null}>
          {header("Room", false)}
          <Switch
            label="Real size"
            checked={real()}
            onChange={(on) => {
              const nominal = roomSize({ ...props.room, widthCm: null, lengthCm: null });
              props.onRoom(
                on
                  ? { ratio: props.room.ratio, widthCm: nominal.w, lengthCm: nominal.h }
                  : { ratio: props.room.ratio, widthCm: null, lengthCm: null },
              );
            }}
          />
          <Show
            when={real()}
            fallback={
              <>
                <div class="flex flex-col gap-1.5">
                  <span class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">
                    Shape
                  </span>
                  <SegmentedTabs
                    semantics="radio"
                    label="Room shape"
                    value={props.room.ratio}
                    items={RATIOS.map((ratio) => ({ value: ratio, label: ratio }))}
                    onChange={(ratio) => {
                      if (ratio !== props.room.ratio) {
                        props.onRoom({ ratio, widthCm: null, lengthCm: null });
                      }
                    }}
                    class="max-w-full"
                    scroll
                  />
                </div>
                <p class={NOTE}>
                  Not to scale. Turn on Real size to check that tables fit and leave room to walk.
                </p>
              </>
            }
          >
            <div class="grid grid-cols-2 gap-2">
              <MetresField
                label="Width"
                cm={props.room.widthCm ?? 0}
                low={MIN_ROOM_CM}
                high={MAX_ROOM_CM}
                step="0.5"
                onSave={(widthCm) => props.onRoom({ ...props.room, widthCm })}
              />
              <MetresField
                label="Length"
                cm={props.room.lengthCm ?? 0}
                low={MIN_ROOM_CM}
                high={MAX_ROOM_CM}
                step="0.5"
                onSave={(lengthCm) => props.onRoom({ ...props.room, lengthCm })}
              />
            </div>
            <p class={NOTE}>
              Drawn to scale. Chairs take 45 cm from a table's edge, and the plan asks for 1 m to
              walk between chair backs.
            </p>
          </Show>
          <p class={NOTE}>Choose a table or anything in the room to change it.</p>
        </Match>
      </Choose>
    </section>
  );
}
