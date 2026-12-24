import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import FileInput from "@cire/ui/file-input";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Textarea } from "@shared/ui/ui/textarea";
import { createMemo, createSignal, For, Show } from "solid-js";

import { createAtLeast } from "../../src/components/ViewBar";
import type { Module } from "../../src/lib/dashboard-route";
import { splitIso } from "../../src/lib/event-datetime";
import { rsvps, WEDDING_DAY } from "../data";
import { Bench, createPick, FieldSlot, Panel, TopRow } from "./kit";
import { dayLong, type Ev, events, fresh, patchEvent, setEvents, weekday } from "./state";

const clock = (iso: string) => {
  const [h, m] = splitIso(iso).time.split(":").map(Number);
  if (h === undefined || m === undefined || Number.isNaN(h)) return "";
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
};
const GAPS: { field: string; label: string; missing: (e: Ev) => boolean }[] = [
  { field: "address", label: "Address", missing: (e) => !e.address },
  { field: "dress", label: "Dress code", missing: (e) => !e.dressCodeDescription },
  { field: "photo", label: "Photo", missing: (e) => !e.imageUrl },
  { field: "end", label: "End time", missing: (e) => !e.endAt },
];
const gapsOf = (e: Ev) => GAPS.filter((g) => g.missing(e));
const REPLIES = [
  { key: "attending", label: "coming", fill: "bg-status-yes" },
  { key: "maybe", label: "maybe", fill: "bg-status-maybe" },
  { key: "declined", label: "can't come", fill: "bg-status-no" },
  { key: "noResponse", label: "no reply", fill: "bg-surface-sunk" },
] as const;

export default function Events(props: { onModule: (m: Module, sub?: string) => void }) {
  const pick = createPick();
  const wide = createAtLeast(92);
  const days = createMemo(() => {
    const by = new Map<string, Ev[]>();
    for (const e of events().toSorted((a, b) => a.startAt.localeCompare(b.startAt))) {
      const key = e.startAt.slice(0, 10);
      by.set(key, [...(by.get(key) ?? []), e]);
    }
    return [...by].map(([key, list]) => ({ key, list }));
  });
  const picked = () => events().find((e) => e.id === pick.id());
  const toFinish = createMemo(() => events().filter((e) => gapsOf(e).length > 0));
  const gapCount = () => toFinish().reduce((n, e) => n + gapsOf(e).length, 0);
  const blank = (): Ev => ({
    ...events()[0]!,
    id: "new",
    name: "",
    startAt: `${WEDDING_DAY}T12:00:00+11:00`,
    endAt: "",
    venueName: null,
    address: null,
    description: "",
    dressCodeDescription: null,
    dressCodePalette: null,
    gettingThere: null,
    imageUrl: null,
  });
  const form = (e: Ev) => (
    <EventForm
      event={e}
      onCancel={pick.close}
      onSave={(next) => {
        if (next.id === "new") {
          const id = fresh();
          setEvents((all) => [...all, { ...next, id }]);
        } else patchEvent(next.id, next);
        pick.close();
        toast.success(`${next.name} saved`);
      }}
      onDelete={() => {
        const kept = events();
        pick.close();
        setEvents((all) => all.filter((x) => x.id !== e.id));
        toast.success(`Deleted ${e.name}`, {
          action: { label: "Undo", onClick: () => setEvents(kept) },
        });
      }}
    />
  );

  return (
    <Bench
      lead
      late
      label="Details to finish and event details"
      side={
        <Show
          when={pick.pane() && pick.id()}
          fallback={
            <Panel
              title={gapCount() > 0 ? "Still to fill in" : "Every detail is in"}
              sub={
                gapCount() > 0
                  ? "Guests see these on your invite"
                  : "Nothing left to add to your events"
              }
            >
              <Show when={gapCount() > 0}>
                <ul>
                  <For each={toFinish()}>
                    {(e) => (
                      <li class="border-border/60 flex flex-col gap-2 border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
                        <span class="text-text text-ui-base leading-ui-snug">{e.name}</span>
                        <span class="flex flex-wrap gap-2">
                          <For each={gapsOf(e)}>
                            {(g) => (
                              <Button
                                variant="dashed"
                                size="sm"
                                type="button"
                                aria-label={`Add ${g.label.toLowerCase()} for ${e.name}`}
                                onClick={() => pick.open(e.id, g.field)}
                              >
                                {g.label}
                              </Button>
                            )}
                          </For>
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Panel>
          }
        >
          <Show
            when={picked()}
            keyed
            fallback={
              <Panel title="Add an event" onClose={pick.close}>
                {form(blank())}
              </Panel>
            }
          >
            {(e) => (
              <Panel title={e.name} onClose={pick.close}>
                {form(e)}
              </Panel>
            )}
          </Show>
        </Show>
      }
    >
      <TopRow
        actions={
          <>
            <Button
              variant="quiet"
              size="form"
              type="button"
              onClick={() => toast("Spreadsheet import and download stay as they are today")}
            >
              Spreadsheet
            </Button>
            <Button
              variant="primary"
              size="form"
              type="button"
              data-pick="new"
              onClick={() => pick.open("new")}
            >
              Add event
            </Button>
          </>
        }
      >
        <p class="text-text text-ui-md">
          <span class="font-medium">{events().length} events</span> over {days().length} days
        </p>
      </TopRow>
      <Show when={!pick.pane() && pick.id() === "new"}>
        <div data-open-form class={cardClass({ padding: "md" })}>
          {form(blank())}
        </div>
      </Show>

      <Show
        when={wide()}
        fallback={
          <ol class="flex flex-col gap-8">
            <For each={days()} keyed={(d) => d.key}>
              {(d) => (
                <li class="grid gap-3 @3xl/list:grid-cols-[7rem_minmax(0,1fr)] @3xl/list:gap-6">
                  <h3 class="flex items-baseline gap-2 @3xl/list:block @3xl/list:pt-4">
                    <span class="text-text text-ui-md leading-ui-tight block font-medium">
                      {dayLong(d().key)}
                    </span>
                    <span class="text-text-muted text-ui-sm block">{weekday(d().key)}</span>
                  </h3>
                  <ul class="flex min-w-0 flex-col gap-3">
                    <For each={d().list}>
                      {(e) => (
                        <EventCard
                          event={e}
                          on={pick.id() === e.id}
                          onOpen={(field) => pick.open(e.id, field)}
                          onModule={props.onModule}
                          inline={!pick.pane() && pick.id() === e.id ? () => form(e) : undefined}
                        />
                      )}
                    </For>
                  </ul>
                </li>
              )}
            </For>
          </ol>
        }
      >
        <ul class="grid grid-cols-2 gap-6">
          <For each={days().flatMap((d) => d.list)}>
            {(e) => (
              <EventCard
                event={e}
                tall
                on={pick.id() === e.id}
                onOpen={(field) => pick.open(e.id, field)}
                onModule={props.onModule}
              />
            )}
          </For>
        </ul>
      </Show>
    </Bench>
  );
}

function EventCard(props: {
  event: Ev;
  tall?: boolean;
  on: boolean;
  onOpen: (field?: string) => void;
  onModule: (m: Module, sub?: string) => void;
  inline?: () => import("@solidjs/web").JSX.Element;
}) {
  const e = () => props.event;
  const replies = () => rsvps.events.find((r) => r.id === e().id);
  return (
    <li
      class={[
        "rounded-ui-lg transition-ui-colors overflow-clip border duration-(--dur-fast)",
        props.on
          ? "border-gold-mark bg-brand-wash"
          : "border-border bg-surface/30 hover:bg-surface/60",
      ]}
    >
      <div class={["relative flex flex-col", { "@xl/list:flex-row": !props.tall }]}>
        <Show
          when={e().imageUrl}
          fallback={
            <div
              class={[
                "border-border relative z-1 flex shrink-0 items-center justify-center border-b px-4",
                props.tall ? "h-40" : "py-3 @xl/list:w-44 @xl/list:border-r @xl/list:border-b-0",
              ]}
            >
              <Button
                variant="dashed"
                size="sm"
                type="button"
                aria-label={`Add a photo for ${e().name}`}
                onClick={() => props.onOpen("photo")}
              >
                Add photo
              </Button>
            </div>
          }
        >
          {(src) => (
            <img
              src={src()}
              alt=""
              class={[
                "w-full shrink-0 object-cover",
                props.tall ? "h-40" : "h-32 @xl/list:h-auto @xl/list:w-44",
              ]}
            />
          )}
        </Show>
        <div class="flex min-w-0 flex-1 flex-col gap-3 p-4">
          <div>
            <button
              type="button"
              data-pick={e().id}
              aria-expanded={props.on ? "true" : "false"}
              onClick={() => props.onOpen()}
              class="font-display text-text text-ui-xl leading-ui-tight focus-visible:after:outline-focus cursor-pointer text-left font-light outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
            >
              {e().name}
            </button>
            <p class="text-text text-ui-base leading-ui-snug">
              <Show when={props.tall}>
                {weekday(e().startAt)} {dayLong(e().startAt)},{" "}
              </Show>
              {clock(e().startAt)}
              {e().endAt ? ` to ${clock(e().endAt)}` : ""}
              <Show when={e().venueName}> · {e().venueName}</Show>
            </p>
            <Show when={e().address}>
              <p class="text-text-muted text-ui-sm leading-ui-snug">{e().address}</p>
            </Show>
          </div>
          <Show
            when={replies()}
            fallback={<p class="text-text-muted text-ui-sm">Nobody invited yet</p>}
          >
            {(r) => (
              <div class="flex flex-col gap-1.5">
                <div
                  aria-hidden="true"
                  class="border-border-strong rounded-ui-pill flex h-2 overflow-clip border"
                >
                  <For each={REPLIES}>
                    {(k) => (
                      <span
                        class={k.fill}
                        style={{ width: `${(r()[k.key] / r().invited) * 100}%` }}
                      />
                    )}
                  </For>
                </div>
                <p class="text-text-muted text-ui-sm flex flex-wrap gap-x-3">
                  <For each={REPLIES}>
                    {(k) => (
                      <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span
                          aria-hidden="true"
                          class={`${k.fill} border-border-strong size-2 rounded-full border`}
                        />
                        <span>
                          <span
                            class={
                              k.key === "attending"
                                ? "text-text font-medium tabular-nums"
                                : "tabular-nums"
                            }
                          >
                            {r()[k.key]}
                          </span>{" "}
                          {k.label}
                        </span>
                      </span>
                    )}
                  </For>
                </p>
              </div>
            )}
          </Show>
          <div class="relative z-1 flex flex-wrap gap-x-4 gap-y-1 self-start">
            <Button
              variant="link"
              type="button"
              aria-label={`Replies for ${e().name}`}
              onClick={() => props.onModule("guests", "rsvps")}
            >
              Replies
            </Button>
            <Button
              variant="link"
              type="button"
              aria-label={`Run sheet for ${e().name}`}
              onClick={() => props.onModule("run-sheet")}
            >
              Run sheet
            </Button>
            <Button
              variant="link"
              type="button"
              aria-label={`Seating for ${e().name}`}
              onClick={() => props.onModule("seating")}
            >
              Seating
            </Button>
          </div>
        </div>
      </div>
      <Show when={props.inline}>
        {(inline) => (
          <div data-open-form class="border-border/60 border-t p-5">
            {inline()()}
          </div>
        )}
      </Show>
    </li>
  );
}

function EventForm(props: {
  event: Ev;
  onSave: (e: Ev) => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const was = props.event;
  const [photo, setPhoto] = createSignal(was.imageUrl);
  const start = splitIso(was.startAt);
  const end = splitIso(was.endAt);
  const text = (name: string, label: string, value: string | null, slot = name, type = "text") => (
    <FieldSlot name={slot}>
      <Field label={label}>
        {(field) => (
          <Input
            size="form"
            class="w-full"
            {...field}
            name={name}
            type={type}
            value={value ?? ""}
          />
        )}
      </Field>
    </FieldSlot>
  );
  return (
    <form
      class="flex flex-col gap-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        const get = (k: string) => String(f.get(k) ?? "").trim();
        const name = get("name");
        if (!name) return;
        const iso = (time: string) => `${get("date")}T${time}:00${start.offset}`;
        props.onSave({
          ...was,
          name,
          startAt: iso(get("start") || "12:00"),
          endAt: get("end") ? iso(get("end")) : "",
          venueName: get("venue") || null,
          address: get("address") || null,
          dressCodeDescription: get("dress") || null,
          description: get("description"),
          gettingThere: get("getting") || null,
          imageUrl: photo(),
        });
      }}
    >
      {text("name", "Name", was.name)}
      <div class="grid grid-cols-2 gap-3 *:min-w-0">
        <div class="col-span-2">{text("date", "Date", start.date, "date", "date")}</div>
        {text("start", "Starts", start.time, "start", "time")}
        {text("end", "Ends", end.time, "end", "time")}
      </div>
      {text("venue", "Venue", was.venueName)}
      {text("address", "Address", was.address)}
      {text("dress", "Dress code", was.dressCodeDescription)}
      <Field label="Description">
        {(field) => (
          <Textarea
            size="form"
            class="w-full"
            rows={2}
            {...field}
            name="description"
            value={was.description}
          />
        )}
      </Field>
      {text("getting", "Getting there", was.gettingThere)}
      <FieldSlot name="photo" class="flex flex-col gap-2">
        <span class="text-text-muted text-ui-xs tracking-ui-wider uppercase">Photo</span>
        <Show when={photo()}>
          {(src) => (
            <img
              src={src()}
              alt=""
              class="border-border rounded-ui-field h-28 w-full border object-cover"
            />
          )}
        </Show>
        <input
          type="hidden"
          value={photo() ?? ""}
          onChange={(ev) => setPhoto(ev.currentTarget.value || null)}
        />
        <div class="flex flex-wrap items-center gap-3">
          <FileInput
            accept="image/*"
            aria-label="Event photo"
            onChange={(ev) => {
              const file = ev.currentTarget.files?.[0];
              if (file) setPhoto(URL.createObjectURL(file));
            }}
          />
          <Show when={photo()}>
            <Button variant="subtle" type="button" onClick={() => setPhoto(null)}>
              Remove
            </Button>
          </Show>
        </div>
      </FieldSlot>
      <div
        style={{ "background-color": "color-mix(in oklab, var(--surface) 30%, var(--bg))" }}
        class="border-border/60 -mx-5 -mb-5 flex flex-wrap items-center gap-2 border-t px-5 py-3 @3xl/panel:sticky @3xl/panel:bottom-0"
      >
        <Button variant="primary" size="form" type="submit">
          Save
        </Button>
        <Button variant="quiet" size="form" type="button" onClick={() => props.onCancel()}>
          Cancel
        </Button>
        <Show when={was.id !== "new"}>
          <Button
            variant="quietDanger"
            size="form"
            type="button"
            class="ml-auto"
            onClick={() => props.onDelete()}
          >
            Delete
          </Button>
        </Show>
      </div>
    </form>
  );
}
