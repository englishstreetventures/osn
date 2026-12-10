import Eyebrow from "@cire/ui/eyebrow";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { AddToCalendar } from "./AddToCalendar";
import { isValidColor, truncateSwatchName } from "./dress-code-render";
import {
  browserTimeZone,
  formatEventDay,
  formatTimeRange,
  guestLocalTime,
  guestPolicyLines,
  invitedNames,
  runOfShowLines,
  timezoneName,
} from "./event-details";
import {
  hasDressCode,
  hasGuestPolicy,
  hasPinterest,
  hasRunOfShow,
  hasText,
  hasVenue,
} from "./invite-emptiness";
import { MapPreview } from "./MapPreview";
import { PinterestBoard } from "./PinterestBoard";
import type { EventSummary, FamilyMember } from "./types";

interface DetailsPanelProps {
  event: EventSummary;
  /** Origin used to stamp the calendar invite's "Invite:" link. */
  siteUrl: string;
  /**
   * The household, for the "who's invited" line, which shows only when some
   * member the couple invited is not invited to this event. Absent ⇒ no line.
   */
  members?: readonly FamilyMember[];
  /** The wedding's RSVP deadline has passed, and a notice says so. */
  rsvpClosed?: boolean;
  /**
   * True once any invited member of the household has a reply on file for
   * this event (`hasAnyHouseholdReply`). Only matters once `rsvpClosed`: it
   * decides the closed notice's next step.
   */
  replied?: boolean;
  /** The deadline day in words, for the closed notice ("RSVPs closed on …"). */
  rsvpClosedOn?: string;
}

function Section(props: { label: string; children: JSX.Element }) {
  return (
    <section>
      <Eyebrow as="h3" class="mb-3">
        {props.label}
      </Eyebrow>
      {props.children}
    </section>
  );
}

function Fact(props: { term: string; icon: JSX.Element; children: JSX.Element }) {
  return (
    <div class="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
      <dt class="text-gold pt-0.5">
        <span aria-hidden="true">{props.icon}</span>
        <span class="sr-only">{props.term}</span>
      </dt>
      <dd class="m-0 min-w-0">{props.children}</dd>
    </div>
  );
}

function Glyph(props: { children: JSX.Element }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="block"
    >
      {props.children}
    </svg>
  );
}

function CalendarGlyph() {
  return (
    <Glyph>
      <rect x="3.5" y="5" width="17" height="15" rx="1.5" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    </Glyph>
  );
}

function PinGlyph() {
  return (
    <Glyph>
      <path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11Z" />
      <circle cx="12" cy="10" r="2.4" />
    </Glyph>
  );
}

function GuestPolicyGlyph() {
  return (
    <Glyph>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19c.6-3 2.8-5 5.5-5s4.9 2 5.5 5" />
      <path d="M18 7.5v6M15 10.5h6" />
    </Glyph>
  );
}

function PeopleGlyph() {
  return (
    <Glyph>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19c.6-3 2.8-5 5.5-5s4.9 2 5.5 5" />
      <circle cx="17" cy="9" r="2.3" />
      <path d="M15.5 14.2c2.3.2 4 1.9 4.5 4.8" />
    </Glyph>
  );
}

/**
 * The holistic "everything about this event" view, one of `EventSheet`'s two
 * panels. Its title, the event's name, and the way to the RSVP form are the
 * sheet's, in the bar above it (`EventSheet`).
 *
 * It leads with the plan, the facts a guest opens it for, as a short list at
 * its top: when (in the event's own zone,
 * spelt out, and on the guest's own clock where that reads differently, with
 * Add to calendar on the row), where (the address, a small map and Open in
 * maps), for a household not all of whom are asked who is invited, and the
 * guest policy. Then, each under its own hairline: the run of show in time
 * order, the occasion (about, the dress code and the moodboard), and how to get
 * there.
 *
 * Every row and section renders only when it has content, so a sparse event —
 * a name, a start and a timezone — collapses to its date, with no empty label
 * and no hairline over nothing.
 */
export function DetailsPanel(props: DetailsPanelProps) {
  const day = createMemo(() => formatEventDay(props.event));
  const timeRange = createMemo(() => formatTimeRange(props.event));
  const zone = createMemo(() => timezoneName(props.event));
  const invited = () => invitedNames(props.members ?? [], props.event.id);
  const description = () => (hasText(props.event.description) ? props.event.description : null);
  const swatches = () =>
    (props.event.dressCodePalette ?? []).filter((swatch) => isValidColor(swatch.color));
  const dressCode = () => hasDressCode(props.event.dressCodeDescription, swatches());
  const dressCodeText = () =>
    hasText(props.event.dressCodeDescription) ? props.event.dressCodeDescription : null;
  const moodboard = () =>
    hasPinterest(props.event.pinterestUrl) ? props.event.pinterestUrl : null;
  const runOfShow = createMemo(() =>
    hasRunOfShow(props.event.runOfShow) ? runOfShowLines(props.event) : [],
  );
  const policy = createMemo(() =>
    hasGuestPolicy(
      props.event.childrenPolicy,
      props.event.plusOnePolicy,
      props.event.guestPolicyNote,
    )
      ? guestPolicyLines(props.event, props.members)
      : null,
  );
  const gettingThere = () => (hasText(props.event.gettingThere) ? props.event.gettingThere : null);

  const [guestZone, setGuestZone] = createSignal<string | null>(null);
  onSettled(() => {
    setGuestZone(browserTimeZone());
  });
  const localTime = createMemo(() => {
    const theirs = guestZone();
    return theirs ? guestLocalTime(props.event, theirs) : null;
  });

  const closedNotice = () => {
    if (!props.rsvpClosed) return null;
    const when = props.rsvpClosedOn
      ? `RSVPs closed on ${props.rsvpClosedOn}.`
      : "RSVPs have closed.";
    const next = props.replied
      ? "To change your household's reply, please contact the couple directly."
      : "To reply now, please contact the couple directly.";
    return `${when} ${next}`;
  };

  return (
    <>
      <header class={{ "mb-6": props.rsvpClosed === true }}>
        <div
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice about the wedding, not the result of anything the guest did.
          role="status"
        >
          <Show when={closedNotice()}>
            {(notice) => (
              <p class="font-body text-ui-sm leading-ui-normal border-border text-text-muted rounded-sm border px-4 py-3">
                {notice()}
              </p>
            )}
          </Show>
        </div>
      </header>

      <dl class="m-0 flex flex-col gap-5">
        <Show when={day()}>
          <Fact term="When" icon={<CalendarGlyph />}>
            <p class="font-body text-text text-ui-md font-light">{day()}</p>
            <Show when={timeRange()}>
              <p class="font-body text-text-muted text-ui-base mt-0.5">
                {timeRange()}
                <Show when={zone()}>{(name) => <> · {name()}</>}</Show>
              </p>
            </Show>
            <Show when={localTime()}>
              {(local) => (
                <p class="font-body text-text-muted text-ui-sm mt-0.5">Your time: {local()}</p>
              )}
            </Show>
            <AddToCalendar event={props.event} siteUrl={props.siteUrl} />
          </Fact>
        </Show>

        <Show when={hasVenue(props.event.address, props.event.mapsUrl, props.event.venueName)}>
          <Fact term="Where" icon={<PinGlyph />}>
            <MapPreview event={props.event} />
          </Fact>
        </Show>

        <Show when={invited()}>
          {(names) => (
            <Fact term="Who's invited" icon={<PeopleGlyph />}>
              <p class="font-body text-text text-ui-base font-light">
                <span aria-hidden="true">Invited: </span>
                {names()}
              </p>
            </Fact>
          )}
        </Show>

        <Show when={policy()}>
          {(lines) => (
            <Fact term="Guest policy" icon={<GuestPolicyGlyph />}>
              <Show when={lines().presets.length > 0}>
                <p class="font-body text-text text-ui-base font-light">
                  <For each={lines().presets}>
                    {(preset, i) => (
                      <>
                        <Show when={i() > 0}>
                          <span aria-hidden="true"> · </span>
                          <span class="sr-only">, </span>
                        </Show>
                        {preset}
                      </>
                    )}
                  </For>
                </p>
              </Show>
              <Show when={lines().note}>
                {(note) => (
                  <p class="font-body text-text-muted text-ui-sm leading-ui-normal mt-0.5 wrap-anywhere whitespace-pre-line">
                    {note()}
                  </p>
                )}
              </Show>
            </Fact>
          )}
        </Show>
      </dl>

      <Show when={runOfShow().length > 0}>
        <div class="border-border/80 mt-7 border-t pt-7">
          <Section label="Run of show">
            <ol class="m-0 flex list-none flex-col gap-2.5 p-0">
              <For each={runOfShow()}>
                {(line) => (
                  <li class="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-3">
                    <time
                      datetime={line.time}
                      class="font-body text-text-muted text-ui-sm pt-0.5 whitespace-nowrap tabular-nums"
                    >
                      {line.clock}
                    </time>{" "}
                    <span class="font-body text-text text-ui-base leading-ui-normal font-light wrap-anywhere">
                      {line.label}
                    </span>
                  </li>
                )}
              </For>
            </ol>
            <Show when={localTime() && zone()}>
              {(name) => (
                <p class="font-body text-text-muted text-ui-sm mt-3">Times are {name()}.</p>
              )}
            </Show>
          </Section>
        </div>
      </Show>

      <Show when={description() || dressCode() || moodboard()}>
        <div class="border-border/80 mt-7 flex flex-col gap-8 border-t pt-7">
          <Show when={description()}>
            {(text) => (
              <Section label="About">
                <p class="font-body text-text-muted text-ui-base leading-ui-relaxed font-light wrap-anywhere whitespace-pre-line">
                  {text()}
                </p>
              </Section>
            )}
          </Show>

          <Show when={dressCode()}>
            <Section label="Dress Code">
              <Show when={dressCodeText()}>
                {(desc) => (
                  <p class="font-body text-text-muted text-ui-base leading-ui-normal mb-5 font-light wrap-anywhere">
                    {desc()}
                  </p>
                )}
              </Show>

              <Show when={swatches().length > 0}>
                <ul class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] gap-x-2 gap-y-4 p-0">
                  <For each={swatches()}>
                    {(swatch) => (
                      <li class="flex flex-col items-center gap-2 text-center">
                        <span
                          aria-hidden="true"
                          class="border-border-strong h-11 w-11 rounded-full border"
                          style={{ "background-color": swatch.color }}
                        />
                        <span class="font-body text-text-muted text-ui-xs leading-ui-snug max-w-full wrap-anywhere">
                          {truncateSwatchName(swatch.name)}
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Section>
          </Show>

          <Show when={moodboard()}>
            {(url) => (
              <Section label="Inspiration">
                <PinterestBoard url={url()} eventName={props.event.name} />
              </Section>
            )}
          </Show>
        </div>
      </Show>

      <Show when={gettingThere()}>
        {(notes) => (
          <div class="border-border/80 mt-7 border-t pt-7">
            <Section label="Getting there">
              <p class="font-body text-text-muted text-ui-base leading-ui-relaxed font-light wrap-anywhere whitespace-pre-line">
                {notes()}
              </p>
            </Section>
          </div>
        )}
      </Show>
    </>
  );
}
