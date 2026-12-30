import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Field } from "@shared/ui/ui/field";
import { InfoPopover } from "@shared/ui/ui/info-popover";
import { Input } from "@shared/ui/ui/input";
import { Label } from "@shared/ui/ui/label";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import { createSignal, createMemo, createUniqueId, For, Show } from "solid-js";

import { api } from "../lib/api";
import { formatPrice } from "../lib/formatPrice";
import { LocationInput } from "../lib/LocationInput";
import {
  toDatetimeLocal,
  localToIso,
  isEndBeforeOrAtStart,
  deriveEndFromDuration,
} from "../lib/utils";

const DURATION_PRESETS: ReadonlyArray<{ label: string; hours: number }> = [
  { label: "1h", hours: 1 },
  { label: "2h", hours: 2 },
  { label: "4h", hours: 4 },
  { label: "8h", hours: 8 },
  { label: "All day", hours: 24 },
];

type Visibility = "public" | "private";
type GuestListVisibility = "public" | "connections" | "private";
type JoinPolicy = "open" | "guest_list";
type CommsChannel = "sms" | "email";

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY"] as const;
type Currency = (typeof CURRENCIES)[number];
const MAX_PRICE_MAJOR = 99999.99;

export function CreateEventForm(props: { onSuccess: () => void; onCancel: () => void }) {
  const [title, setTitle] = createSignal("");
  const [startTime, setStartTime] = createSignal(toDatetimeLocal(epochMilliseconds()));
  const [endTime, setEndTime] = createSignal("");
  const [location, setLocation] = createSignal("");
  const [latitude, setLatitude] = createSignal<number | undefined>(undefined);
  const [longitude, setLongitude] = createSignal<number | undefined>(undefined);
  const [description, setDescription] = createSignal("");
  const [visibility, setVisibility] = createSignal<Visibility>("public");
  const [guestListVisibility, setGuestListVisibility] = createSignal<GuestListVisibility>("public");
  const [joinPolicy, setJoinPolicy] = createSignal<JoinPolicy>("open");
  const [allowInterested, setAllowInterested] = createSignal(true);
  const [commsChannels, setCommsChannels] = createSignal<Set<CommsChannel>>(new Set(["email"]));
  const [priceInput, setPriceInput] = createSignal("");
  const [priceCurrency, setPriceCurrency] = createSignal<Currency>("USD");
  const [submitting, setSubmitting] = createSignal(false);
  const [timesChecked, setTimesChecked] = createSignal(false);
  const [priceChecked, setPriceChecked] = createSignal(false);
  const formId = createUniqueId();
  let endInput: HTMLInputElement | undefined;
  let priceBox: HTMLInputElement | undefined;
  let channelBoxes: HTMLFieldSetElement | undefined;
  let buttonPressed = false;

  const parsedPrice = createMemo(() => {
    const raw = priceInput().trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  });
  const priceError = createMemo(() => {
    const p = parsedPrice();
    if (p === null) return "";
    if (Number.isNaN(p)) return "Enter a valid number";
    if (p < 0) return "Price cannot be negative";
    if (p > MAX_PRICE_MAJOR) return `Max price is ${MAX_PRICE_MAJOR}`;
    return "";
  });
  const pricePreview = createMemo(() => {
    const p = parsedPrice();
    if (p === null || Number.isNaN(p) || p === 0) return "Free";
    const exp = priceCurrency() === "JPY" ? 0 : 2;
    return formatPrice(Math.round(p * 10 ** exp), priceCurrency());
  });

  const endTimeError = createMemo(() =>
    isEndBeforeOrAtStart(startTime(), endTime()) ? "End time must be after start time" : "",
  );
  const commsError = createMemo(() =>
    commsChannels().size === 0 ? "Pick at least one channel" : "",
  );

  const shownEndError = () => (timesChecked() ? endTimeError() : "");
  const shownPriceError = () => (priceChecked() ? priceError() : "");

  const leaveTimes = (e: FocusEvent) => {
    if (!buttonPressed && !(e.relatedTarget instanceof HTMLButtonElement)) setTimesChecked(true);
  };
  const notePress = (e: PointerEvent) => {
    buttonPressed = e.target instanceof Element && e.target.closest("button") !== null;
  };
  const noteKey = () => {
    buttonPressed = false;
  };

  function toggleChannel(channel: CommsChannel) {
    setCommsChannels((prev) => {
      const next = new Set(prev);
      if (next.has(channel)) next.delete(channel);
      else next.add(channel);
      return next;
    });
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    buttonPressed = false;
    setTimesChecked(true);
    setPriceChecked(true);
    if (endTimeError()) return endInput?.focus();
    if (priceError()) return priceBox?.focus();
    if (commsError()) return channelBoxes?.querySelector("input")?.focus();
    setSubmitting(true);
    try {
      const p = parsedPrice();
      const includePrice = p !== null && !Number.isNaN(p) && p > 0;
      const { error } = await api.events.post({
        title: title(),
        startTime: localToIso(startTime()),
        endTime: endTime() ? localToIso(endTime()) : undefined,
        location: location() || undefined,
        latitude: latitude(),
        longitude: longitude(),
        description: description() || undefined,
        visibility: visibility(),
        guestListVisibility: guestListVisibility(),
        joinPolicy: joinPolicy(),
        allowInterested: allowInterested(),
        commsChannels: Array.from(commsChannels()),
        priceAmount: includePrice ? p : undefined,
        priceCurrency: includePrice ? priceCurrency() : undefined,
      });
      if (error) {
        // eslint-disable-next-line no-console -- DEV-only client-side debug logging
        if (import.meta.env.DEV) console.error("Failed to create event:", error);
        toast.error("Failed to create event");
        return;
      }
      props.onSuccess();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card padding="sm" class="mb-4">
      <form
        ref={(form) => {
          form.addEventListener("pointerdown", notePress);
          form.addEventListener("keydown", noteKey);
        }}
        onSubmit={handleSubmit}
        class="flex flex-col gap-4"
      >
        <Field labelTreatment="plain" label="Title">
          {(field) => (
            <Input
              {...field}
              type="text"
              required
              value={title()}
              onInput={(e) => setTitle(e.currentTarget.value)}
            />
          )}
        </Field>

        <div class="flex flex-col gap-3 md:flex-row">
          <Field labelTreatment="plain" label="Start time" class="flex-1">
            {(field) => (
              <Input
                {...field}
                type="datetime-local"
                required
                value={startTime()}
                onInput={(e) => {
                  setStartTime(e.currentTarget.value);
                  setTimesChecked(false);
                }}
                onBlur={leaveTimes}
              />
            )}
          </Field>
          <Field
            labelTreatment="plain"
            label="End time"
            class="flex-1"
            errors={shownEndError() ? [shownEndError()] : []}
          >
            {(field) => (
              <Input
                {...field}
                ref={endInput}
                type="datetime-local"
                min={startTime()}
                value={endTime()}
                onInput={(e) => {
                  setEndTime(e.currentTarget.value);
                  setTimesChecked(false);
                }}
                onBlur={leaveTimes}
                onInvalid={() => setTimesChecked(true)}
              />
            )}
          </Field>
        </div>

        <Show when={!endTime()}>
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center">
              <Label id={`${formId}-duration`}>How long will it run?</Label>
              <InfoPopover
                label="About event duration"
                body="Pick a rough length so we can show guests when it wraps. You can also set an exact end time above, or leave it open if you're not sure."
              />
            </div>
            <fieldset aria-labelledby={`${formId}-duration`} class="flex min-w-0 flex-wrap gap-2">
              <For each={DURATION_PRESETS}>
                {(preset) => (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setEndTime(deriveEndFromDuration(startTime(), preset.hours))}
                  >
                    {preset.label}
                  </Button>
                )}
              </For>
            </fieldset>
            <p class="text-muted-foreground text-xs">
              If you're not sure, your event will be marked as{" "}
              <span class="font-medium">maybe finished</span> after 8 hours and{" "}
              <span class="font-medium">automatically closed</span> after 12 hours. You can close it
              manually any time.
            </p>
          </div>
        </Show>

        <Field labelTreatment="plain" label="Location">
          {(field) => (
            <LocationInput
              id={field.id}
              value={location()}
              onValue={(v) => {
                setLocation(v);
                setLatitude(undefined);
                setLongitude(undefined);
              }}
              onCoords={(lat, lng) => {
                setLatitude(lat);
                setLongitude(lng);
              }}
            />
          )}
        </Field>

        <Field labelTreatment="plain" label="Description">
          {(field) => (
            <Textarea
              {...field}
              rows={3}
              value={description()}
              onInput={(e) => setDescription(e.currentTarget.value)}
              class="resize-none"
            />
          )}
        </Field>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center">
            <Label for={`${formId}-price`}>Price</Label>
            <InfoPopover
              label="About event price"
              body="Optional. Leave blank (or 0) for free events. Shown as a badge on the event card."
            />
          </div>
          <div class="flex gap-2">
            <Input
              id={`${formId}-price`}
              ref={priceBox}
              type="number"
              inputmode="decimal"
              min={0}
              max={MAX_PRICE_MAJOR}
              step={priceCurrency() === "JPY" ? 1 : 0.01}
              placeholder="0"
              value={priceInput()}
              onInput={(e) => {
                setPriceInput(e.currentTarget.value);
                setPriceChecked(false);
              }}
              onBlur={() => setPriceChecked(true)}
              onInvalid={() => setPriceChecked(true)}
              class="flex-1"
              aria-describedby={`${formId}-price-note`}
              aria-invalid={shownPriceError() ? "true" : undefined}
            />
            <Select
              aria-label="Currency"
              class="w-auto"
              value={priceCurrency()}
              onChange={(e) => setPriceCurrency(e.currentTarget.value as Currency)}
            >
              {CURRENCIES.map((c) => (
                <option value={c}>{c}</option>
              ))}
            </Select>
          </div>
          <div id={`${formId}-price-note`}>
            <Show
              when={shownPriceError()}
              fallback={<p class="text-muted-foreground text-xs">Preview: {pricePreview()}</p>}
            >
              <p role="alert" class="text-destructive text-ui-sm">
                {shownPriceError()}
              </p>
            </Show>
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center">
            <Label id={`${formId}-visibility`}>Event visibility</Label>
            <InfoPopover
              label="About event visibility"
              body="Public events can appear in Discover and the Pulse feed. Private events are only reachable by direct link or invite — they won't show up in anyone else's feed."
            />
          </div>
          <RadioGroup
            aria-labelledby={`${formId}-visibility`}
            value={visibility()}
            onChange={(v) => setVisibility(v as Visibility)}
            name="visibility"
          >
            <RadioGroupItem value="public" label="Public" />
            <RadioGroupItem value="private" label="Private (link only)" />
          </RadioGroup>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center">
            <Label id={`${formId}-guestListVisibility`}>Guest list visibility</Label>
            <InfoPopover
              label="About guest list visibility"
              body="Public = anyone who can see the event sees who's going. Connections = only your connections can see the list. Private = only you can see — others see counts only."
            />
          </div>
          <RadioGroup
            aria-labelledby={`${formId}-guestListVisibility`}
            value={guestListVisibility()}
            onChange={(v) => setGuestListVisibility(v as GuestListVisibility)}
            name="guestListVisibility"
          >
            <RadioGroupItem value="public" label="Public" />
            <RadioGroupItem value="connections" label="Connections only" />
            <RadioGroupItem value="private" label="Hidden" />
          </RadioGroup>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center">
            <Label id={`${formId}-joinPolicy`}>Who can RSVP?</Label>
            <InfoPopover
              label="About join policy"
              body="Open = anyone with the link can RSVP going or maybe. Guest list = you invite specific people first, and only invited users can RSVP going."
            />
          </div>
          <RadioGroup
            aria-labelledby={`${formId}-joinPolicy`}
            value={joinPolicy()}
            onChange={(v) => setJoinPolicy(v as JoinPolicy)}
            name="joinPolicy"
          >
            <RadioGroupItem value="open" label="Anyone with the link" />
            <RadioGroupItem value="guest_list" label="Guest list only" />
          </RadioGroup>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center">
            <Label id={`${formId}-allowInterested`}>Allow "Maybe" replies?</Label>
            <InfoPopover
              label="About Maybe replies"
              body="When enabled, guests can RSVP Maybe in addition to Going / Can't make it. Turn off for strict Yes/No events."
            />
          </div>
          <RadioGroup
            aria-labelledby={`${formId}-allowInterested`}
            value={allowInterested() ? "yes" : "no"}
            onChange={(v) => setAllowInterested(v === "yes")}
            name="allowInterested"
          >
            <RadioGroupItem value="yes" label="Yes" />
            <RadioGroupItem value="no" label="No" />
          </RadioGroup>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center">
            <Label id={`${formId}-comms`}>How to reach guests</Label>
            <InfoPopover
              label="About announcement channels"
              body="The channels you'll use to send reminders and announcements (blasts) to guests. Pick one or both — actual sending lands later; for now you can preview how blasts will appear on the event page."
            />
          </div>
          <fieldset
            ref={channelBoxes}
            aria-labelledby={`${formId}-comms`}
            aria-describedby={commsError() ? `${formId}-comms-error` : undefined}
            class="flex min-w-0 flex-wrap gap-x-4 gap-y-2"
          >
            <Checkbox
              checked={commsChannels().has("email")}
              onChange={() => toggleChannel("email")}
              label="Email"
            />
            <Checkbox
              checked={commsChannels().has("sms")}
              onChange={() => toggleChannel("sms")}
              label="SMS"
            />
          </fieldset>
          <Show when={commsError()}>
            {(err) => (
              <p id={`${formId}-comms-error`} role="alert" class="text-destructive text-ui-sm">
                {err()}
              </p>
            )}
          </Show>
        </div>

        <div class="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={props.onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={submitting()}>
            {submitting() ? "Creating…" : "Create"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
