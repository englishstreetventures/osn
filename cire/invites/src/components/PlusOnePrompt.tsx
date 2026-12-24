import Button, { proseLinkClass } from "@cire/ui/button";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, createUniqueId, flush, For, onCleanup, Show } from "solid-js";

import { invitedMembers } from "./plus-one";
import {
  hasUnansweredEvents,
  isSamePerson,
  isValidPlusOneSaveResponse,
  plusOneOf,
  plusOneRefusalMessage,
  removalTakesHousehold,
  withPlusOneRemoved,
  withPlusOneSaved,
} from "./plus-one-updates";
import { readAnswers } from "./rsvp-answers";
import type { ClaimResult, FamilyMember, RsvpSummary } from "./types";
import { formatNames } from "./utils";

/**
 * The household's plus-ones, in the claim and welcome panel: a member the
 * couple lets bring a guest names them here, and can rename or remove them
 * until the RSVP deadline. Past it, a named guest is shown and nothing can be
 * changed, as with the rest of the invite.
 *
 * The page owns the household. This component only asks the API, and hands
 * the page an update to apply to its claim result, so the Respond dialog, the
 * greeting and every card read the change from the one copy.
 *
 * The person named never sees the invite, so the prompt asks the household to
 * pass the privacy notice on to them (GDPR Art. 14 — the data about them is
 * not collected from them).
 */

interface PlusOnePromptProps {
  /** cire-api origin. */
  apiUrl: string;
  /** The claim result's members, plus-ones included. */
  members: readonly FamilyMember[];
  /** The claim result's replies, for the reminder to answer for a guest. */
  rsvps: readonly RsvpSummary[];
  /** The claim result's `answers`, for what a new name clears. */
  answers?: unknown;
  /** The RSVP deadline has passed: show named guests, change nothing. */
  closed: boolean;
  /** Apply a change to the page's claim result. */
  onChange: (update: (result: ClaimResult) => ClaimResult) => void;
  /**
   * Placement and corner from the panel that hosts it: the corner depends on
   * whether that panel is itself a card.
   */
  class?: string;
}

const NAME_MAX = 100;

const LABEL = "font-body text-text-muted text-ui-sm block";

const FIRST_NAME_MISSING = "Please enter your guest's first name.";

function clearedWords(dietary: boolean, answers: boolean): string {
  return formatNames([
    ...(dietary ? ["dietary requirements"] : []),
    ...(answers ? ["meal choice", "answers"] : []),
  ]);
}

export function PlusOnePrompt(props: PlusOnePromptProps) {
  const headingId = createUniqueId();

  const invited = createMemo(() => invitedMembers(props.members));
  const permitted = createMemo(() => invited().filter((m) => m.plusOneAllowed === true));

  const rows = createMemo(() =>
    invited().filter((m) => {
      const named = plusOneOf(props.members, m.guestId) !== undefined;
      return props.closed ? named : named || m.plusOneAllowed === true;
    }),
  );

  const [announcement, setAnnouncement] = createSignal<string | null>(null);
  let heading: HTMLHeadingElement | undefined;

  function rowGone(message: string) {
    setAnnouncement(message);
    heading?.focus();
  }

  const alone = () => invited().length === 1;

  const lead = () => {
    if (alone())
      return "You're welcome to bring a guest. Add their name so the couple can plan for them.";
    const who = permitted().map((m) => m.firstName);
    if (who.length === 0) return null;
    return who.length === 1
      ? `${who[0]} is welcome to bring a guest. Add their name so the couple can plan for them.`
      : `${formatNames(who)} are each welcome to bring a guest. Add their names so the couple can plan for them.`;
  };

  return (
    <Show when={rows().length > 0 || announcement() !== null}>
      <section
        class={`border-gold/30 border px-5 py-6 text-left wrap-anywhere max-[20rem]:px-3 ${props.class ?? ""}`}
        aria-labelledby={headingId}
      >
        <h3
          id={headingId}
          ref={heading}
          tabindex={-1}
          class="font-display text-gold-ink text-ui-lg leading-ui-tight mb-1 font-light italic"
        >
          {props.closed ? (rows().length === 1 ? "Your guest" : "Your guests") : "Bringing a guest"}
        </h3>
        <Show when={!props.closed && lead()}>
          {(text) => (
            <p class="text-text-muted text-ui-sm leading-ui-normal mb-4 font-light">{text()}</p>
          )}
        </Show>

        <div class="mt-4 flex flex-col gap-5">
          <For each={rows()}>
            {(inviter) => (
              <PlusOneRow
                apiUrl={props.apiUrl}
                inviter={inviter}
                plusOne={plusOneOf(props.members, inviter.guestId)}
                members={props.members}
                allowed={inviter.plusOneAllowed === true}
                closed={props.closed}
                labelled={!alone()}
                rsvps={props.rsvps}
                answers={props.answers}
                onChange={props.onChange}
                onGone={rowGone}
              />
            )}
          </For>
        </div>
        <output class="text-text-muted text-ui-sm block font-light empty:hidden">
          {announcement() ?? ""}
        </output>

        <p class="text-text-muted text-ui-xs leading-ui-normal mt-5 font-light">
          Your guest won&apos;t see this invitation, so please share our{" "}
          <a href="/privacy/" target="_blank" rel="noopener noreferrer" class={proseLinkClass()}>
            privacy notice
            <span class="sr-only"> (opens in a new tab)</span>
          </a>{" "}
          with them. It explains what we keep about them and why.
        </p>
      </section>
    </Show>
  );
}

interface PlusOneRowProps {
  apiUrl: string;
  inviter: FamilyMember;
  plusOne: FamilyMember | undefined;
  members: readonly FamilyMember[];
  allowed: boolean;
  closed: boolean;
  labelled: boolean;
  rsvps: readonly RsvpSummary[];
  answers?: unknown;
  onChange: (update: (result: ClaimResult) => ClaimResult) => void;
  onGone: (message: string) => void;
}

type Mode = "view" | "edit" | "confirm";

function fullName(member: Pick<FamilyMember, "firstName" | "lastName">): string {
  return `${member.firstName} ${member.lastName}`.trim();
}

function PlusOneRow(props: PlusOneRowProps) {
  const firstId = createUniqueId();
  const lastId = createUniqueId();
  const errorId = createUniqueId();

  const [mode, setMode] = createSignal<Mode>("view");
  const [first, setFirst] = createSignal("");
  const [last, setLast] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const firstRefused = () => error() === FIRST_NAME_MISSING;

  let firstInput: HTMLInputElement | undefined;
  let changeButton: HTMLButtonElement | undefined;
  let removeButton: HTMLButtonElement | undefined;
  let keepButton: HTMLButtonElement | undefined;

  let inFlight: AbortController | null = null;
  onCleanup(() => inFlight?.abort());

  const url = () => `${props.apiUrl}/api/plus-one/${encodeURIComponent(props.inviter.guestId)}`;

  const open = () => !props.closed;
  const showForm = () => open() && (props.plusOne ? mode() === "edit" : props.allowed);

  const onFile = createMemo(() => {
    const id = props.plusOne?.guestId;
    return {
      dietary: props.rsvps.some(
        (r) =>
          r.guestId === id && (r.dietary.trim().length > 0 || (r.dietaryPresets?.length ?? 0) > 0),
      ),
      answers: readAnswers(props.answers).some((a) => a.guestId !== null && a.guestId === id),
    };
  });
  const onFileWords = () => clearedWords(onFile().dietary, onFile().answers);

  const takesHousehold = () =>
    removalTakesHousehold(
      { members: props.members, rsvps: props.rsvps, answers: props.answers },
      props.inviter.guestId,
    );

  function focusNamed() {
    (changeButton ?? removeButton)?.focus();
  }

  async function request(init: RequestInit): Promise<Response | null> {
    setBusy(true);
    setError(null);
    setNotice(null);
    inFlight = new AbortController();
    try {
      const res = await fetch(url(), { ...init, credentials: "include", signal: inFlight.signal });
      if (res.ok) return res;
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      setError(
        plusOneRefusalMessage(res.status, typeof body?.error === "string" ? body.error : undefined),
      );
      return null;
    } catch (err) {
      if ((err as { name?: string } | undefined)?.name !== "AbortError") {
        setError("Could not connect. Please check your connection.");
      }
      return null;
    } finally {
      inFlight = null;
      setBusy(false);
    }
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (busy()) return;
    const firstName = first().trim();
    const lastName = last().trim();
    if (!firstName) {
      setError(FIRST_NAME_MISSING);
      firstInput?.focus();
      return;
    }
    const before = props.plusOne;
    const held = onFile();
    const res = await request({
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ firstName, lastName }),
    });
    if (!res) return;

    const saved: unknown = await res.json().catch(() => null);
    if (!isValidPlusOneSaveResponse(saved)) {
      setError("Your guest was saved, but this page couldn't show it. Please reload the page.");
      return;
    }
    props.onChange((result) => withPlusOneSaved(result, saved));
    setMode("view");
    const renamed =
      before?.guestId === saved.plusOne.guestId && !isSamePerson(before, saved.plusOne);
    const gone = clearedWords(
      saved.dietaryCleared === true || (renamed && held.dietary),
      saved.answersCleared === true || (renamed && held.answers),
    );
    const cleared = gone
      ? ` The ${gone} given for them were cleared. Add them again under Respond.`
      : "";
    const shown = fullName(saved.plusOne);
    if (before === undefined && !saved.created) {
      setNotice(
        shown === fullName({ firstName, lastName })
          ? `A guest was already added, so their name was changed to ${shown}.${cleared}`
          : `A guest was already added: ${shown}.`,
      );
    } else if (cleared) {
      setNotice(cleared.trim());
    }
    flush();
    focusNamed();
  }

  function startEdit() {
    const guest = props.plusOne;
    if (!guest) return;
    setFirst(guest.firstName);
    setLast(guest.lastName);
    setError(null);
    setNotice(null);
    setMode("edit");
    flush();
    firstInput?.focus();
  }

  function cancelEdit() {
    setError(null);
    setMode("view");
    flush();
    focusNamed();
  }

  function askRemove() {
    setError(null);
    setNotice(null);
    setMode("confirm");
    flush();
    keepButton?.focus();
  }

  function keep() {
    setMode("view");
    flush();
    removeButton?.focus();
  }

  async function remove() {
    if (busy()) return;
    const guest = props.plusOne;
    const res = await request({ method: "DELETE" });
    if (!res) return;
    const message = guest ? `${fullName(guest)} removed.` : "Guest removed.";
    if (!props.allowed) {
      props.onGone(message);
      props.onChange((result) => withPlusOneRemoved(result, props.inviter.guestId));
      return;
    }
    props.onChange((result) => withPlusOneRemoved(result, props.inviter.guestId));
    setFirst("");
    setLast("");
    setMode("view");
    setNotice(message);
    flush();
    firstInput?.focus();
  }

  return (
    <fieldset class="m-0 min-w-0 border-0 p-0">
      <Show when={props.labelled}>
        <legend class="font-body text-text-muted text-ui-xs mb-1.5 p-0">
          {props.inviter.firstName}&apos;s guest
        </legend>
      </Show>

      <Show
        when={showForm()}
        fallback={
          <Show when={props.plusOne}>
            {(guest) => (
              <Show
                when={mode() === "confirm" && open()}
                fallback={
                  <>
                    <p class="text-text text-ui-base font-light" translate="no">
                      {fullName(guest())}
                    </p>
                    <Show when={open()}>
                      <div class="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                        <Show when={props.allowed}>
                          <Button
                            variant="touchLink"
                            ref={changeButton}
                            onClick={startEdit}
                            disabled={busy()}
                          >
                            Change name
                          </Button>
                        </Show>
                        <Button
                          variant="touchLink"
                          ref={removeButton}
                          onClick={askRemove}
                          disabled={busy()}
                        >
                          Remove
                        </Button>
                      </div>
                      <Show when={hasUnansweredEvents(guest(), props.rsvps)}>
                        <p class="text-text-muted text-ui-sm mt-2 font-light">
                          Answer for {guest().firstName} under Respond on each event.
                        </p>
                      </Show>
                    </Show>
                  </>
                }
              >
                <p class="text-text text-ui-sm font-light">
                  Remove {fullName(guest())}? Any replies you&apos;ve given for them are removed
                  too.
                  {takesHousehold()
                    ? " Your household's answers for any event nobody else is coming to are removed as well."
                    : ""}
                </p>
                <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Button variant="danger" onClick={() => void remove()} disabled={busy()}>
                    {busy() ? "Removing…" : "Yes, remove"}
                  </Button>
                  <Button variant="touchLink" ref={keepButton} onClick={keep} disabled={busy()}>
                    Keep
                  </Button>
                </div>
              </Show>
            )}
          </Show>
        }
      >
        <form class="flex flex-col gap-3" onSubmit={(e) => void save(e)}>
          <div>
            <label for={firstId} class={LABEL}>
              First name
            </label>
            <Input
              fill="ink"
              size="touch"
              class="mt-1.5"
              id={firstId}
              ref={firstInput}
              type="text"
              value={first()}
              onInput={(e) => setFirst(e.currentTarget.value)}
              name="firstName"
              maxlength={NAME_MAX}
              autocomplete="off"
              spellcheck="false"
              disabled={busy()}
              aria-describedby={firstRefused() ? errorId : undefined}
              aria-invalid={firstRefused() ? "true" : undefined}
            />
          </div>
          <div>
            <label for={lastId} class={LABEL}>
              Last name
            </label>
            <Input
              fill="ink"
              size="touch"
              class="mt-1.5"
              id={lastId}
              type="text"
              value={last()}
              onInput={(e) => setLast(e.currentTarget.value)}
              name="lastName"
              maxlength={NAME_MAX}
              autocomplete="off"
              spellcheck="false"
              disabled={busy()}
            />
          </div>
          <Show when={onFileWords()}>
            {(what) => (
              <p class="text-text-muted text-ui-sm font-light">
                {`Changing the name clears the ${what()} you gave for ${props.plusOne?.firstName}.`}
              </p>
            )}
          </Show>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="submit" variant="cta" disabled={busy()}>
              {props.plusOne
                ? busy()
                  ? "Saving…"
                  : "Save name"
                : busy()
                  ? "Adding…"
                  : "Add guest"}
            </Button>
            <Show when={props.plusOne}>
              <Button variant="touchLink" onClick={cancelEdit} disabled={busy()}>
                Cancel
              </Button>
            </Show>
          </div>
        </form>
      </Show>

      <Show when={error()}>
        <Notice id={errorId} size="inline" tone="danger" alert class="mt-2">
          {error()}
        </Notice>
      </Show>
      <output class="text-text-muted text-ui-sm mt-2 block font-light empty:hidden">
        {notice() ?? ""}
      </output>
    </fieldset>
  );
}
