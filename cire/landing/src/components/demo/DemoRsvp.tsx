import type { DietaryPreset } from "@cire/dietary";
import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import DietaryPresets from "@cire/ui/dietary-presets";
import Eyebrow, { eyebrowClass } from "@cire/ui/eyebrow";
import Reveal from "@cire/ui/reveal";
import { Input } from "@shared/ui/ui/input";
import { heldWhileClosing } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

import { DemoModal } from "./DemoModal";

const EVENT_DATE_CLASS = `${eyebrowClass()} mb-1`;

const EVENT_CARD_CLASS = `${cardClass({ fill: "opaque" })} gap-0`;

interface DemoMember {
  guestId: string;
  firstName: string;
  lastName: string;
  eventIds: string[];
}

interface DemoEvent {
  id: string;
  name: string;
  date: string;
  location: string;
  description: string;
}

const DEMO_EVENTS: DemoEvent[] = [
  {
    id: "ceremony",
    name: "The Ceremony",
    date: "Saturday, 20 March 2027",
    location: "Cliffside Chapel, Byron Bay",
    description: "Vows at golden hour, followed by canapés on the lawn.",
  },
  {
    id: "reception",
    name: "The Reception",
    date: "Saturday, 20 March 2027",
    location: "The Glasshouse, Byron Bay",
    description: "Dinner, dancing and a little late-night magic.",
  },
];

const DEMO_MEMBERS: DemoMember[] = [
  {
    guestId: "g-amara",
    firstName: "Amara",
    lastName: "Reyes",
    eventIds: ["ceremony", "reception"],
  },
  { guestId: "g-sam", firstName: "Sam", lastName: "Reyes", eventIds: ["ceremony", "reception"] },
];

type Attending = "attending" | "declined" | null;

export function DemoRsvp() {
  const [rsvpEvent, setRsvpEvent] = createSignal<DemoEvent | null>(null);

  return (
    <div class="border-border bg-surface-raised rounded-ui-lg mx-auto max-w-160 overflow-hidden border shadow-2xl">
      <div class="border-border flex items-center justify-center border-b px-4 py-3 text-center">
        <Eyebrow as="span" tone="muted">
          A live Cire invitation
        </Eyebrow>
      </div>

      <div class="px-6 py-10 text-center max-[15rem]:px-2 md:px-10">
        <Eyebrow class="mb-3">Together with their families</Eyebrow>
        <h3 class="font-display text-text leading-ui-none mb-2 text-[clamp(2rem,6vw,2.75rem)] font-light italic">
          Amara &amp; Sam
        </h3>
        <p class="font-body text-text-muted text-ui-base mb-8 font-light">
          request the pleasure of your company
        </p>

        <div class="flex flex-col gap-4 text-left">
          <For each={DEMO_EVENTS}>
            {(event) => (
              <article class={EVENT_CARD_CLASS}>
                <h4 class="font-display text-text mb-1 text-xl font-normal italic">{event.name}</h4>
                <p class={EVENT_DATE_CLASS}>{event.date}</p>
                <p class="font-body text-text-muted text-ui-sm mb-2">{event.location}</p>
                <p class="font-body text-text-muted text-ui-sm leading-ui-normal mb-4 font-light">
                  {event.description}
                </p>
                <Button
                  variant="cta"
                  class="min-h-11 self-start max-[15rem]:self-stretch"
                  onClick={() => setRsvpEvent(event)}
                >
                  Respond
                </Button>
              </article>
            )}
          </For>
        </div>

        <p class="font-body text-text-muted text-ui-xs tracking-ui-wide mt-6">
          This is an interactive preview. Responses aren&rsquo;t saved.
        </p>
      </div>

      <DemoRsvpModal
        event={rsvpEvent()}
        members={DEMO_MEMBERS}
        onClose={() => setRsvpEvent(null)}
      />
    </div>
  );
}

interface DemoRsvpModalProps {
  event: DemoEvent | null;
  members: DemoMember[];
  onClose: () => void;
}

interface MemberState {
  attending: Attending;
  dietary: string;
  dietaryPresets: readonly DietaryPreset[];
}

function DemoRsvpModal(props: DemoRsvpModalProps) {
  const shownEvent = heldWhileClosing(() => props.event);

  const eventMembers = createMemo(() =>
    props.members.filter((m) => m.eventIds.includes(shownEvent()?.id ?? "")),
  );

  const [responses, setResponses] = createSignal<Record<string, MemberState>>({});
  const [error, setError] = createSignal<string | null>(null);
  const [submitted, setSubmitted] = createSignal(false);
  const titleId = createUniqueId();

  createEffect(
    () => shownEvent()?.id,
    () => {
      setResponses(
        Object.fromEntries(
          eventMembers().map((m) => [
            m.guestId,
            { attending: null, dietary: "", dietaryPresets: [] } as MemberState,
          ]),
        ),
      );
      setError(null);
      setSubmitted(false);
    },
  );

  function setAttending(guestId: string, attending: Attending) {
    setResponses((prev) => ({ ...prev, [guestId]: { ...prev[guestId]!, attending } }));
  }
  function setDietaryPresets(guestId: string, dietaryPresets: readonly DietaryPreset[]) {
    setResponses((prev) => ({ ...prev, [guestId]: { ...prev[guestId]!, dietaryPresets } }));
  }

  function setDietary(guestId: string, dietary: string) {
    setResponses((prev) => ({ ...prev, [guestId]: { ...prev[guestId]!, dietary } }));
  }

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError(null);
    const current = responses();
    const allAnswered = eventMembers().every((m) => current[m.guestId]?.attending !== null);
    if (!allAnswered) {
      setError("Please respond for everyone in your party.");
      return;
    }
    setSubmitted(true);
  }

  return (
    <DemoModal open={props.event !== null} onClose={props.onClose} labelledBy={titleId}>
      <Show
        when={!submitted()}
        fallback={
          <div class="py-6 text-center">
            <h3 id={titleId} class="font-display text-text text-ui-xl mb-4 font-light italic">
              That&rsquo;s the feeling.
            </h3>
            <p class="font-body text-text-muted text-ui-base leading-ui-normal mb-7 font-light">
              On a real Cire invitation, your reply would be on its way to the couple and counted in
              their live guest dashboard. Here, nothing is saved. It&rsquo;s just a taste.
            </p>
            <Button variant="cta" size="lg" onClick={() => props.onClose()}>
              Close
            </Button>
          </div>
        }
      >
        <h3 id={titleId} class="font-display text-text text-ui-xl mb-2 font-light italic">
          <span class="sr-only">Respond,</span> {shownEvent()?.name}
        </h3>
        <div
          class="mb-6"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: a Notice is a `<div>`, which `<output>` (phrasing content) may not hold, and this note is about the demo, not the result of anything the visitor did.
          role="status"
        >
          <Notice size="sm" tone="accent">
            Interactive preview. Your reply won&rsquo;t be saved.
          </Notice>
        </div>

        <form class="flex flex-col gap-5" onSubmit={handleSubmit}>
          <For each={eventMembers()}>
            {(member) => {
              const guestId = member.guestId;
              return (
                <fieldset class="border-border m-0 min-w-0 rounded-sm border p-5">
                  <legend class="font-display text-text text-ui-md mb-3 font-normal italic">
                    {member.firstName} {member.lastName}
                  </legend>
                  <div class="@container">
                    <div class="flex gap-2 @max-[16rem]:flex-col">
                      <Button
                        variant="choice"
                        size="md"
                        class="min-h-11 flex-1"
                        aria-pressed={
                          responses()[guestId]?.attending === "attending" ? "true" : "false"
                        }
                        onClick={() => setAttending(guestId, "attending")}
                      >
                        Attending
                      </Button>
                      <Button
                        variant="choice"
                        size="md"
                        class="min-h-11 flex-1"
                        aria-pressed={
                          responses()[guestId]?.attending === "declined" ? "true" : "false"
                        }
                        onClick={() => setAttending(guestId, "declined")}
                      >
                        Not attending
                      </Button>
                    </div>
                  </div>
                  <Show when={responses()[guestId]?.attending === "attending"}>
                    <div class="mt-3">
                      <DietaryPresets
                        value={responses()[guestId]?.dietaryPresets ?? []}
                        onChange={(next) => setDietaryPresets(guestId, next)}
                        label={`Dietary requirements for ${member.firstName}`}
                        wrap
                      />
                    </div>
                    <Reveal when={responses()[guestId]?.dietaryPresets.includes("other") ?? false}>
                      <label class="font-body text-text-muted text-ui-sm mt-3 block">
                        <span class="tracking-ui-wide uppercase">Anything else</span>
                        <Input
                          fill="ink"
                          size="touch"
                          class="mt-1.5"
                          type="text"
                          placeholder="e.g. no onion or garlic"
                          value={responses()[guestId]?.dietary ?? ""}
                          onInput={(e) => setDietary(guestId, e.currentTarget.value)}
                          maxlength={500}
                        />
                      </label>
                    </Reveal>
                  </Show>
                </fieldset>
              );
            }}
          </For>

          <div class="border-border bg-surface sticky -bottom-[max(2.5rem,env(safe-area-inset-bottom))] -mx-6 -mb-[max(2.5rem,env(safe-area-inset-bottom))] flex flex-col gap-3 border-t px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-[20rem]:static md:-bottom-10 md:-mb-10 md:pb-4">
            <Show when={error()}>
              <Notice size="inline" tone="danger" alert>
                {error()}
              </Notice>
            </Show>
            <div class="flex flex-wrap gap-3">
              <Button variant="quiet" class="flex-1" onClick={() => props.onClose()}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" class="flex-1">
                Send RSVP
              </Button>
            </div>
          </div>
        </form>
      </Show>
    </DemoModal>
  );
}
