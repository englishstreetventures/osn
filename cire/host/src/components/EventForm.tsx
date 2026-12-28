import Button from "@cire/ui/button";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createUniqueId, flush, For, Show } from "solid-js";

import { splitIso } from "../lib/event-datetime";
import { dayInFull } from "../lib/event-days";
import {
  CHILDREN_POLICY_OPTIONS,
  childrenPolicyOf,
  PLUS_ONE_POLICY_OPTIONS,
  plusOnePolicyOf,
} from "../lib/event-guest-details";
import { inZone } from "../lib/event-place";
import {
  dayOn,
  endAtTime,
  endDay,
  endOnDay,
  endsBeforeStart,
  endsOnOwnDay,
  moveDate,
  startAtTime,
} from "../lib/event-times";
import type { DraftEvent, EventField, EventPatch, FieldError } from "../lib/guest-event-draft";
import type { ImageCrop } from "../lib/image-crop";
import { optionalLabel } from "../lib/optional-label";
import { CLEAR_OF_SAVE_BAR, saveBarHeight } from "../lib/save-bar";
import type { ScheduleProblem } from "../lib/schedule-editor";
import { describeTimeZone, timeZoneGroups } from "../lib/timezones";
import { haptic } from "../lib/touch-feedback";
import ColorPicker from "./ColorPicker";
import DatePicker from "./DatePicker";
import EventCityField, { createCityCheck } from "./EventCityField";
import EventPhotoField, { type ShownPhoto } from "./EventPhotoField";
import FieldErrors from "./FieldErrors";
import RunOfShowField from "./RunOfShowField";

const CONTROL = "input, select, textarea, button";

const NEW_SWATCH = { name: "", color: "#d4af37" };

const orNull = (typed: string): string | null => (typed === "" ? null : typed);

const HINT = "font-body text-text-muted text-ui-xs leading-ui-snug";

const CLEAR_OF_BARS_LABEL =
  "[&_:is(button,input,select,textarea,a,[tabindex])]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+2rem)]";

const CLEAR_OF_PANE_TOP = "[&_:is(button,input,select,textarea,a,[tabindex])]:scroll-mt-8";

const POLICY = "min-w-36 flex-1 max-[20rem]:min-w-[min(100%,9rem)]";

type TextFieldName = Extract<
  EventField,
  | "name"
  | "venueName"
  | "address"
  | "mapsUrl"
  | "pinterestUrl"
  | "dressCodeDescription"
  | "description"
  | "gettingThere"
  | "guestPolicyNote"
>;

function TextField(props: {
  label: JSX.Element;
  field: TextFieldName;
  value: string | null;
  errors: readonly string[];
  onText: (typed: string) => void;
  hint?: string;
  placeholder?: string;
  rows?: number;
  url?: boolean;
}) {
  return (
    <div data-pick-field={props.field}>
      <Field label={props.label} hint={props.hint} errors={props.errors}>
        {(control) =>
          props.rows === undefined ? (
            <Input
              size="form"
              class="w-full"
              dir={props.url ? "ltr" : "auto"}
              autocomplete="off"
              {...control}
              type={props.url ? "url" : undefined}
              value={props.value ?? ""}
              placeholder={props.placeholder}
              onInput={(e) => props.onText(e.currentTarget.value)}
            />
          ) : (
            <Textarea
              size="form"
              class="w-full"
              dir="auto"
              {...control}
              rows={props.rows}
              value={props.value ?? ""}
              placeholder={props.placeholder}
              resize="none"
              onInput={(e) => props.onText(e.currentTarget.value)}
            />
          )
        }
      </Field>
    </div>
  );
}

function TimeInput(props: {
  value: string;
  disabled: boolean;
  onTime: (time: string) => void;
  field: { id: string; "aria-describedby": string | undefined; "aria-invalid": "true" | undefined };
  also: string | undefined;
}) {
  let input!: HTMLInputElement;
  createEffect(
    () => props.value,
    (value) => {
      if (input.value !== value) input.value = value;
    },
  );
  return (
    <Input
      ref={(el) => (input = el)}
      size="form"
      class="w-full"
      {...props.field}
      aria-describedby={
        [props.field["aria-describedby"], props.also].filter(Boolean).join(" ") || undefined
      }
      type="time"
      disabled={props.disabled}
      onInput={(e) => props.onTime(e.currentTarget.value)}
    />
  );
}

/**
 * An event's details to fill in: every field it has, in the order the host
 * knows them, over a foot that keeps Save in reach. Nothing is stored until
 * Save, the photo included.
 *
 * What is wrong is said once Save is pressed, under each field, and Save takes
 * focus to the first of them. A run-of-show item says its own as it is left.
 *
 * A field reached with Tab is brought clear of the bars by hand: Chromium does
 * so for a button or a menu, but counts a text field under a bar as in view and
 * leaves its `scroll-margin` alone.
 */
export default function EventForm(props: {
  event: DraftEvent;
  /** What keeps this event from being saved. */
  errors: readonly FieldError[];
  /** What is wrong with it as stored, which a save lets stand. */
  stored: readonly FieldError[];
  /** The API keeps an event's run of show, notes and guest policy. */
  eventDetails: boolean;
  /** The API keeps an event's city. */
  eventPlaces: boolean;
  /** The day the calendar opens on for an event with none. */
  opensOn: string | null;
  photo: ShownPhoto | null;
  onPhoto: (photo: File | "remove") => void;
  onSaveCrop: (crop: ImageCrop | null) => Promise<void>;
  /** The form stands in the side column, whose foot is its own. */
  pane: boolean;
  /** A save or a delete is out. */
  busy: "saving" | "deleting" | "asking" | null;
  problem: ScheduleProblem | null;
  /** What a reload could not keep of the words typed here. */
  notes: readonly string[];
  /** Read the events again and keep what is typed. Answers whether it could. */
  onReload: () => Promise<boolean>;
  onPatch: (patch: EventPatch) => void;
  /** Stores the form. Answers whether it is done with. */
  onSave: () => Promise<boolean>;
  onCancel: () => void;
  /** Absent for an event not stored yet. */
  onDelete?: () => Promise<boolean>;
}): JSX.Element {
  const [pressed, setPressed] = createSignal(false);
  let form!: HTMLFormElement;
  let fields!: HTMLDivElement;
  let save!: HTMLButtonElement;
  const foot = saveBarHeight(() => fields);
  const cityCheck = createCityCheck();

  const errorsOf = (field: EventField): string[] =>
    pressed()
      ? props.errors
          .filter((error) => error.field === field && error.item === undefined)
          .map((error) => error.message)
      : [];
  const example = (words: string) => (props.event.id === null ? words : undefined);
  const paletteErrorId = createUniqueId();
  const swatchWrong = (at: number) =>
    pressed() &&
    props.errors.some((error) => error.field === "dressCodePalette" && error.swatch === at);
  const itemErrors = () => props.errors.filter((error) => error.item !== undefined);

  const start = createMemo(() => splitIso(props.event.startAt));
  const endTime = () => splitIso(props.event.endAt).time;
  const dated = () => dayOn(props.event.startAt);
  const ends = createMemo(() => endDay(props.event));
  const [asksEndDay, setAsksEndDay] = createSignal(false);
  const picksEndDay = () => dated() !== null && (asksEndDay() || endsOnOwnDay(props.event));
  const nextDay = () => (ends()?.daysAfter === 1 && endTime() !== "" ? ends()!.date : null);
  const early = () => endsBeforeStart(props.event);
  const undatedId = createUniqueId();
  const endId = createUniqueId();

  const dateMissing = () => props.event.startAt.trim() === "" || dated() === null;

  const openEndDay = () => {
    setAsksEndDay(true);
    flush();
    form.querySelector<HTMLElement>("[data-end-day] button")?.focus();
  };

  let palette!: HTMLDivElement;
  const swatches = () => props.event.dressCodePalette;
  const setSwatch = (at: number, patch: { name?: string; color?: string }) =>
    props.onPatch({
      dressCodePalette: swatches().with(at, { ...swatches()[at]!, ...patch }),
    });
  const removeSwatch = (at: number) => {
    props.onPatch({ dressCodePalette: swatches().filter((_, i) => i !== at) });
    flush();
    const names = palette.querySelectorAll<HTMLElement>("[data-swatch-name]");
    (
      names[at] ??
      names[at - 1] ??
      palette.querySelector<HTMLElement>("[data-swatch-add]")
    )?.focus();
  };

  const focusFirstError = () => {
    if (form.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    flush();
    const wrong = form.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid]');
    const at = wrong?.matches(CONTROL) ? wrong : wrong?.querySelector<HTMLElement>(CONTROL);
    at?.focus();
    at?.scrollIntoView?.({ block: "nearest" });
  };

  const sendFrom = async (send: () => Promise<boolean>) => {
    const at = document.activeElement;
    if (await send()) return;
    flush();
    if (document.activeElement !== document.body) return;
    if (at instanceof HTMLElement && at.isConnected) at.focus({ preventScroll: true });
  };

  const submit = () => {
    if (props.busy) return;
    setPressed(true);
    const cityStands = cityCheck.passes();
    flush();
    if (props.errors.length > 0) {
      if (cityStands) haptic("reject");
      focusFirstError();
      return;
    }
    if (!cityStands) return;
    void sendFrom(() => props.onSave());
  };

  const reload = async () => {
    if (!(await props.onReload())) return;
    flush();
    if (save.isConnected) save.focus();
  };

  const bind = (field: TextFieldName) => ({
    field,
    value: props.event[field],
    errors: errorsOf(field),
    onText: (typed: string) =>
      props.onPatch({
        [field]: field === "name" || field === "description" ? typed : orNull(typed),
      }),
  });

  return (
    <form
      ref={(el) => (form = el)}
      novalidate
      class="flex min-w-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Show when={props.stored.length > 0}>
        <Notice tone="warn" size="sm">
          <p>These saved details need fixing. Your other changes still save.</p>
          <For each={props.stored}>{(error) => <p>{error.message}</p>}</For>
        </Notice>
      </Show>
      <div
        ref={(el) => (fields = el)}
        data-event-fields
        onKeyUp={({ key, target }) => {
          if (key === "Tab") (target as HTMLElement).scrollIntoView?.({ block: "nearest" });
        }}
        inert={props.busy !== null}
        class={[
          "flex min-w-0 flex-col gap-4",
          CLEAR_OF_SAVE_BAR,
          props.pane ? CLEAR_OF_PANE_TOP : CLEAR_OF_BARS_LABEL,
        ]}
      >
        <TextField label="Name" {...bind("name")} />

        <div data-pick-field="startAt">
          <DatePicker
            label="Date"
            value={dated()}
            opensOn={props.opensOn}
            required
            errors={dateMissing() ? errorsOf("startAt") : []}
            onChange={(date) => date && props.onPatch(moveDate(props.event, date))}
          />
        </div>
        <div class="flex flex-col gap-1.5">
          <div class="grid grid-cols-2 items-start gap-3 max-[20rem]:grid-cols-1">
            <Field label="Starts" errors={dateMissing() ? [] : errorsOf("startAt")}>
              {(field) => (
                <TimeInput
                  field={field}
                  value={start().time}
                  disabled={dated() === null}
                  also={dated() === null ? undatedId : undefined}
                  onTime={(time) => props.onPatch(startAtTime(props.event, time))}
                />
              )}
            </Field>
            <div data-pick-field="endAt">
              <Field label={optionalLabel("Ends")} errors={errorsOf("endAt")}>
                {(field) => (
                  <TimeInput
                    field={field}
                    value={endTime()}
                    disabled={dated() === null}
                    also={dated() === null ? undatedId : nextDay() || early() ? endId : undefined}
                    onTime={(time) => props.onPatch({ endAt: endAtTime(props.event, time) })}
                  />
                )}
              </Field>
            </div>
          </div>
          <Show when={dated() === null}>
            <p id={undatedId} class={HINT}>
              Pick the date first.
            </p>
          </Show>
          <Show when={early()}>
            <Notice tone="warn" size="inline" id={endId}>
              This ends before it starts.
            </Notice>
          </Show>
          <Show when={nextDay()}>
            {(day) => (
              <p id={endId} class={HINT}>
                Ends the next day, {dayInFull(day())}
              </p>
            )}
          </Show>
          <Show when={dated() !== null && !picksEndDay()}>
            <Button
              variant="link"
              size="sm"
              type="button"
              class="min-h-6 self-start"
              onClick={openEndDay}
            >
              Ends on another day
            </Button>
          </Show>
        </div>
        <Show when={picksEndDay()}>
          <div data-end-day>
            <DatePicker
              label="End date"
              value={ends()?.date ?? null}
              opensOn={dated()}
              onChange={(date) => {
                if (date === null) setAsksEndDay(false);
                props.onPatch({ endAt: endOnDay(props.event, date) });
              }}
            />
          </div>
        </Show>
        <Field
          label="Time zone"
          hint={
            props.event.timezone.trim() === ""
              ? "Pick the zone the event's times are in."
              : `Times are local to ${describeTimeZone(props.event.timezone.trim(), dated())}.`
          }
          errors={errorsOf("timezone")}
        >
          {(field) => (
            <Select
              size="form"
              class="min-w-0"
              {...field}
              value={props.event.timezone}
              onChange={(e) => props.onPatch(inZone(props.event, e.currentTarget.value))}
            >
              <Show when={props.event.timezone.trim() === ""}>
                <option value="">Select a time zone…</option>
              </Show>
              <For each={timeZoneGroups(props.event.timezone)}>
                {(group) => (
                  <optgroup label={group.label}>
                    <For each={group.zones}>{(zone) => <option value={zone}>{zone}</option>}</For>
                  </optgroup>
                )}
              </For>
            </Select>
          )}
        </Field>

        <TextField
          label="Venue"
          hint="Shown above the address on your invite."
          placeholder={example("Orchard Hall")}
          {...bind("venueName")}
        />
        <TextField label="Address" {...bind("address")} />
        <Show when={props.eventPlaces}>
          <EventCityField event={props.event} onPatch={props.onPatch} check={cityCheck} />
        </Show>
        <TextField
          label="Maps link"
          url
          placeholder={example("https://maps.google.com/…")}
          {...bind("mapsUrl")}
        />

        <TextField label="Dress code" rows={2} {...bind("dressCodeDescription")} />
        <div ref={(el) => (palette = el)} data-pick-field="dressCodePalette">
          <Fieldset legend="Dress code colours">
            <For each={swatches()} keyed={false}>
              {(swatch, i) => (
                <div class="flex flex-wrap items-center gap-2">
                  <Field labelHidden label={`Swatch ${i + 1} name`} class="min-w-20 flex-1">
                    {(field) => (
                      <Input
                        size="form"
                        class="w-full"
                        dir="auto"
                        {...field}
                        aria-invalid={swatchWrong(i) ? "true" : undefined}
                        aria-describedby={swatchWrong(i) ? paletteErrorId : undefined}
                        data-swatch-name
                        value={swatch().name}
                        placeholder="Blush"
                        onInput={(e) => setSwatch(i, { name: e.currentTarget.value })}
                      />
                    )}
                  </Field>
                  <ColorPicker
                    label={`Swatch ${i + 1}`}
                    labelHidden
                    required
                    value={swatch().color}
                    onChange={(color) => color && setSwatch(i, { color })}
                  />
                  <Button
                    variant="bareDanger"
                    size="icon"
                    type="button"
                    onClick={() => removeSwatch(i)}
                    aria-label={`Remove swatch ${i + 1}`}
                  >
                    ✕
                  </Button>
                </div>
              )}
            </For>
            <FieldErrors id={paletteErrorId} words={[...new Set(errorsOf("dressCodePalette"))]} />
            <Button
              variant="outline"
              size="sm"
              type="button"
              class="self-start"
              data-swatch-add
              onClick={() => props.onPatch({ dressCodePalette: [...swatches(), NEW_SWATCH] })}
            >
              Add swatch
            </Button>
          </Fieldset>
        </div>
        <TextField
          label="Pinterest link"
          url
          placeholder={example("https://www.pinterest.com/…")}
          {...bind("pinterestUrl")}
        />

        <TextField
          label="Description"
          hint="Shown under About in the event's details, and in guests' calendar entries."
          rows={3}
          {...bind("description")}
        />
        <Show when={props.eventDetails}>
          <TextField
            label={optionalLabel("Getting there")}
            hint="Parking, transport and access. Shown last in the event's details."
            placeholder={example(
              "Free parking on Sample Lane. The nearest station is a 10-minute walk.",
            )}
            rows={3}
            {...bind("gettingThere")}
          />
        </Show>

        <EventPhotoField
          photo={props.photo}
          onChoose={(file) => props.onPhoto(file)}
          onRemove={() => {
            props.onPhoto("remove");
            flush();
            form.querySelector<HTMLElement>('[data-pick-field="photo"] input')?.focus();
          }}
          onSaveCrop={props.onSaveCrop}
        />

        <Show when={props.eventDetails}>
          <RunOfShowField
            event={props.event}
            errors={itemErrors()}
            listErrors={errorsOf("runOfShow")}
            onPatch={props.onPatch}
          />
          <Fieldset legend={optionalLabel("Guest policy")}>
            <div class="flex flex-col gap-3">
              <div class="flex flex-wrap gap-3">
                <Field label="Children" class={POLICY}>
                  {(field) => (
                    <Select
                      size="form"
                      class="min-w-0"
                      {...field}
                      value={props.event.childrenPolicy ?? ""}
                      onChange={(e) =>
                        props.onPatch({ childrenPolicy: childrenPolicyOf(e.currentTarget.value) })
                      }
                    >
                      <For each={CHILDREN_POLICY_OPTIONS}>
                        {(option) => <option value={option.value}>{option.label}</option>}
                      </For>
                    </Select>
                  )}
                </Field>
                <Field label="Plus-ones" class={POLICY}>
                  {(field) => (
                    <Select
                      size="form"
                      class="min-w-0"
                      {...field}
                      value={props.event.plusOnePolicy ?? ""}
                      onChange={(e) =>
                        props.onPatch({ plusOnePolicy: plusOnePolicyOf(e.currentTarget.value) })
                      }
                    >
                      <For each={PLUS_ONE_POLICY_OPTIONS}>
                        {(option) => <option value={option.value}>{option.label}</option>}
                      </For>
                    </Select>
                  )}
                </Field>
              </div>
              <TextField
                label="Note"
                hint="Who may bring a plus-one is set per guest, on the Households tab."
                placeholder={example("Babes in arms are welcome.")}
                rows={2}
                {...bind("guestPolicyNote")}
              />
            </div>
          </Fieldset>
        </Show>
      </div>

      <div
        ref={foot}
        data-event-foot
        class={[
          "border-border/60 shallow:static sticky z-10 flex flex-col gap-3 border-t bg-(--card-ground) py-3 max-[20rem]:static",
          props.pane
            ? "bottom-0 -mx-5 -mb-5 px-5"
            : "bottom-(--foot-h) -mx-4 -mb-4 px-4 max-[22rem]:px-3",
        ]}
      >
        <Show when={props.notes.length > 0}>
          <Notice tone="warn" size="sm" alert>
            <For each={props.notes}>{(note) => <p class="wrap-anywhere">{note}</p>}</For>
          </Notice>
        </Show>
        <Show when={props.problem}>
          {(problem) => (
            <Notice
              tone="danger"
              size="sm"
              alert
              action={
                <Show when={problem().stale}>
                  <Button
                    class="mt-2"
                    variant="outline"
                    size="sm"
                    type="button"
                    aria-disabled={props.busy ? "true" : undefined}
                    onClick={() => void reload()}
                  >
                    Reload and keep my edits
                  </Button>
                </Show>
              }
            >
              <p>{problem().message}</p>
            </Notice>
          )}
        </Show>
        <div class="flex flex-wrap items-center gap-2 max-[22rem]:gap-1.5">
          <Button
            ref={(el) => (save = el)}
            variant="primary"
            size="form"
            type="submit"
            aria-disabled={props.busy ? "true" : undefined}
          >
            {props.busy === "saving" ? "Saving…" : "Save"}
          </Button>
          <Button
            variant="quiet"
            size="form"
            type="button"
            aria-disabled={props.busy ? "true" : undefined}
            onClick={() => props.onCancel()}
          >
            Cancel
          </Button>
          <Show when={props.onDelete}>
            {(remove) => (
              <Button
                variant="quietDanger"
                size="form"
                type="button"
                class="ml-auto"
                aria-disabled={props.busy ? "true" : undefined}
                onClick={() => void sendFrom(remove())}
              >
                {props.busy === "deleting" ? "Deleting…" : "Delete"}
              </Button>
            )}
          </Show>
        </div>
      </div>
    </form>
  );
}
