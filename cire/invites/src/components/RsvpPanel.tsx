import { GUEST_DIETARY_CONSENT, PLUS_ONE_DIETARY_ATTESTATION } from "@cire/dietary";
import Button, { proseLinkClass } from "@cire/ui/button";
import DietaryPresets from "@cire/ui/dietary-presets";
import Reveal from "@cire/ui/reveal";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  onCleanup,
  Show,
  For,
  type Accessor,
} from "solid-js";

import { isPlusOne } from "./plus-one";
import { hasHouseholdResponded } from "./rsvp-responded";
import { savedDwellMs } from "./rsvp-saved";
import type { EventSummary, FamilyMember, RsvpSummary } from "./types";
import { formatNames, isValidRsvpSaveResponse } from "./utils";

const ANSWER_PAIR_CLASS = "flex gap-2 @max-[16rem]:flex-col";
const ANSWER_CLASS = "min-h-11 flex-1";

export interface RsvpPanelProps {
  event: EventSummary;
  members: ReadonlyArray<FamilyMember>;
  existingRsvps?: ReadonlyArray<RsvpSummary>;
  apiUrl: string;
  /**
   * Organiser host preview — the RSVP stays fully interactive (pick, type,
   * submit) but is a deliberate NO-OP: a valid submit never hits the API and
   * nothing is saved. Lets a host feel the guest flow without polluting their
   * own RSVP data. A banner makes the no-op explicit.
   */
  preview?: boolean;
  /**
   * The wedding's RSVP deadline has passed — the sheet becomes a read-only view
   * of whatever this household already answered: the submit button is gone, so
   * there is nothing to send, and the sheet's title for it reads "Your RSVP"
   * rather than "Respond" (`EventSheet`). Each member's answer on file is written out ("Attending", "Not
   * attending", "Not decided", "No reply") in place of the answer buttons, the
   * dietary choices stay on show but disabled, and the consent boxes give way to
   * a line saying dietary requirements on file are shared with the caterers.
   *
   * A household with a reply on file reaches it on purpose, from the event
   * card's "RSVP given" or the details' "View your RSVP" badge. It is also
   * what a sheet already open becomes when the deadline passes under it. The
   * server refuses a write past the deadline regardless (403 `rsvp_closed`).
   */
  closed?: boolean;
  /** The deadline day in words, for the closed banner ("RSVPs closed on …"). */
  closedOn?: string;
  /** Closes the whole sheet: Cancel, and the end of the saved dwell. */
  onClose: () => void;
  /**
   * Whether this panel is the one on screen. Default true. `EventSheet` keeps a
   * panel mounted, hidden, after the guest moves to the other one; a hidden
   * panel must not take focus for itself (see the deadline focus rescue).
   */
  active?: boolean;
  /**
   * Told whether the form is busy: a save in flight, or a saved reply the
   * sheet is about to close on. While it is there is nothing to come back to,
   * so the sheet offers no way to the details (`EventSheet`).
   */
  onBusyChange?: (busy: boolean) => void;
  onSubmitted?: (updated: RsvpSummary[]) => void;
  /**
   * Fired as this sheet closes itself after the save that CROSSES INTO a
   * complete response for this event — every invited member now has a reply on
   * file, and at least one of them did not before. That crossing is the thing
   * the Respond-button sweep exists to mark (see `rsvp-responded.ts`), so this
   * fires at most once per household per event, and it fires paired with
   * `onClose` precisely because the sweep is only watchable once this sheet is
   * out of the way.
   *
   * Two kinds of save deliberately do NOT fire it, and both still get the toast
   * and still close the sheet:
   *
   *  - a save that leaves the party still incomplete (the household may submit
   *    with only some members answered — see `handleSubmit`), since they have
   *    not finished responding to this event yet;
   *  - an EDIT to a reply that was already complete when the sheet opened,
   *    since nothing about completeness changed. Re-running the sweep there
   *    would animate a transition into a state the button is already in.
   *
   * The host preview is the one place this fires repeatedly, and correctly so:
   * preview writes no rows, so from its point of view every save is the first.
   *
   * Deliberately separate from `onSubmitted`, which fires only on the real
   * path, at submit time, and is what actually persists the reply. Preview's
   * celebration is real; preview's data write is not.
   *
   * A guest who dismisses the sheet early (Escape, the close chip, a backdrop
   * tap) cancels the dwell timer and so never gets the celebration — correctly:
   * they have already moved on. The permanent tick still appears, because it
   * is driven by the recorded data (`responded`), not by this cue.
   */
  onConfirmed?: () => void;
  /**
   * The household has the member step on and has not said who is answering
   * ("Who are you?" in the welcome panel). Save stays disabled, with a line
   * pointing there; the server refuses the write the same way (409).
   */
  memberRequired?: boolean;
  /**
   * The household member the page shows as answering ("Answering as …"), or
   * null for none. Sent with the save, so the server records a reply only
   * under the member the person at the keyboard saw.
   */
  answeringAs?: string | null;
  /**
   * The server refused the save with 409 `member_required` or
   * `member_changed`: the page shows the member step. Reached when the
   * session's member changed after the page read it ("Not you?", or a new
   * choice, in another tab; or the organiser removed that guest), when the
   * page was loaded before the API sent `member` at all, or, in a wedding
   * excluded from the member step, when the payload's flag read timed out and
   * the write's did not.
   */
  onMemberRequired?: () => void;
}

type Attending = "attending" | "declined" | null;

interface RsvpSaveBody {
  rsvps: readonly object[];
  memberGuestId?: string;
}

const MEMBER_REQUIRED_COPY = "Choose who you are under the welcome above, then reply.";

function answeredBy(
  rsvps: ReadonlyArray<RsvpSummary>,
  guestId: string,
  eventId: string,
): string | null {
  const row = rsvps.find((r) => r.guestId === guestId && r.eventId === eventId);
  return row?.submittedBy?.firstName ?? null;
}

async function failureCode(res: Response): Promise<string | undefined> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : undefined;
}

type ConsentBoxName = "consent" | "attestation";

function createConsentBox(
  covered: Accessor<readonly FamilyMember[]>,
  hadConsent: (guestId: string) => boolean,
) {
  const alreadyCovers = createMemo(() => {
    const people = covered();
    return people.length > 0 && people.every((m) => hadConsent(m.guestId));
  });
  const [checked, setChecked] = createSignal(false);
  createEffect(alreadyCovers, (now) => {
    setChecked(now);
  });
  return { checked, setChecked };
}

interface MemberState {
  attending: Attending;
  dietary: string;
  dietaryPresets: readonly string[];
  hadConsent: boolean;
}

/**
 * The RSVP form for one event: a fieldset per invited member, the dietary
 * consent boxes, and a sticky Cancel / Save bar. One of `EventSheet`'s two
 * panels; the sheet supplies the dialog, its theme and its close.
 */
export function RsvpPanel(props: RsvpPanelProps) {
  const eventMembers = createMemo(() =>
    props.members.filter((m) => m.eventIds.includes(props.event.id)),
  );

  const priorRsvps = props.existingRsvps ?? [];

  function initialResponses() {
    const map: Record<string, MemberState> = {};
    const prior = priorRsvps;
    for (const m of eventMembers()) {
      const existing = prior.find((r) => r.guestId === m.guestId && r.eventId === props.event.id);
      let attending: Attending = null;
      if (existing) {
        if (existing.status === "attending") attending = "attending";
        else if (existing.status === "declined") attending = "declined";
      }
      map[m.guestId] = {
        attending,
        dietary: existing?.dietary ?? "",
        dietaryPresets: existing?.dietaryPresets ?? [],
        hadConsent: existing?.dietaryConsentCurrent === true,
      };
    }
    return map;
  }

  const [responses, setResponses] = createSignal<Record<string, MemberState>>(initialResponses());

  const rowOnFile = (guestId: string) =>
    priorRsvps.find((r) => r.guestId === guestId && r.eventId === props.event.id);

  function showsDietary(guestId: string): boolean {
    if (!props.closed) return responses()[guestId]?.attending === "attending";
    const row = rowOnFile(guestId);
    return row !== undefined && row.status !== "declined";
  }

  const dietaryOnFile = () =>
    eventMembers().some((m) => {
      const row = rowOnFile(m.guestId);
      if (!row || row.status === "declined") return false;
      return row.dietary.trim().length > 0 || (row.dietaryPresets ?? []).length > 0;
    });

  function answerOnFile(guestId: string): string {
    const row = rowOnFile(guestId);
    if (row?.status === "attending") return "Attending";
    if (row?.status === "declined") return "Not attending";
    if (row?.status === "maybe") return "Not decided";
    return "No reply";
  }
  const membersWithDietaryData = createMemo(() =>
    eventMembers().filter((m) => {
      const state = responses()[m.guestId];
      if (!state || state.attending !== "attending") return false;
      return state.dietary.trim().length > 0 || state.dietaryPresets.length > 0;
    }),
  );

  const ownWithDietaryData = createMemo(() =>
    membersWithDietaryData().filter((m) => !isPlusOne(m)),
  );

  const plusOnesWithDietaryData = createMemo(() =>
    membersWithDietaryData().filter((m) => isPlusOne(m)),
  );

  const hadConsent = (guestId: string) => responses()[guestId]?.hadConsent === true;
  const consent = createConsentBox(ownWithDietaryData, hadConsent);
  const attestation = createConsentBox(plusOnesWithDietaryData, hadConsent);

  const guestOf = (member: FamilyMember): string | null => {
    if (!isPlusOne(member)) return null;
    const inviter = props.members.find((m) => m.guestId === member.plusOneOf);
    return inviter ? `${inviter.firstName}'s guest` : "Guest";
  };

  const [error, setErrorText] = createSignal<string | null>(null);
  const [refusedBox, setRefusedBox] = createSignal<ConsentBoxName>();
  const setError = (text: string | null, box?: ConsentBoxName) => {
    setErrorText(text);
    setRefusedBox(box);
  };
  const errorId = createUniqueId();
  const refuses = (box: ConsentBoxName) => refusedBox() === box;
  const [loading, setLoading] = createSignal(false);
  const [saved, setSaved] = createSignal(false);
  createEffect(
    () => loading() || saved(),
    (busy) => {
      props.onBusyChange?.(busy);
    },
  );

  let inFlight: AbortController | null = null;
  onCleanup(() => inFlight?.abort());

  let dwellTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (dwellTimer !== undefined) clearTimeout(dwellTimer);
  });

  function enterSavedState(celebrate: boolean, requestMs: number) {
    setSaved(true);
    toast.success(`Your RSVP for ${props.event.name} has been recorded.`);
    dwellTimer = setTimeout(() => {
      dwellTimer = undefined;
      if (celebrate) props.onConfirmed?.();
      props.onClose();
    }, savedDwellMs(requestMs));
  }

  function setAttending(guestId: string, attending: Attending) {
    setResponses((prev) => ({
      ...prev,
      [guestId]: { ...prev[guestId]!, attending },
    }));
  }

  function setDietary(guestId: string, dietary: string) {
    setResponses((prev) => ({
      ...prev,
      [guestId]: { ...prev[guestId]!, dietary },
    }));
  }

  function setDietaryPresets(guestId: string, dietaryPresets: readonly string[]) {
    setResponses((prev) => ({
      ...prev,
      [guestId]: { ...prev[guestId]!, dietaryPresets },
    }));
  }

  const locked = () => loading() || saved() || (props.closed ?? false);
  const blockedByMember = () => props.memberRequired === true && props.preview !== true;

  let dismissRef: HTMLButtonElement | undefined;
  createEffect(
    () => props.closed ?? false,
    (nowClosed, wasClosed) => {
      const justClosed = nowClosed && wasClosed === false;
      if (!justClosed) return;
      setResponses(initialResponses());
      if (!dismissRef || props.active === false) return;
      const active = document.activeElement;
      if (!active || active === document.body) dismissRef.focus();
    },
  );

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError(null);

    const submittedAt = performance.now();

    if (saved() || loading()) return;

    if (props.closed) return;
    if (blockedByMember()) return;

    const current = responses();
    const visible = eventMembers();
    const answered = visible.filter((m) => current[m.guestId]?.attending !== null);
    if (answered.length === 0) {
      setError("Please respond for at least one person in your party.");
      return;
    }
    const own = visible.filter((m) => !isPlusOne(m));
    const nowComplete = own.length > 0 && own.every((m) => current[m.guestId]?.attending !== null);
    const wasComplete = hasHouseholdResponded(props.event, props.members, priorRsvps);
    const celebrate = nowComplete && !wasComplete;

    if (ownWithDietaryData().length > 0 && !consent.checked()) {
      setError("Please tick the box to let us store your dietary requirements.", "consent");
      return;
    }
    if (plusOnesWithDietaryData().length > 0 && !attestation.checked()) {
      const names = formatNames(plusOnesWithDietaryData().map((m) => m.firstName));
      setError(
        `Please confirm that ${names} agreed to their dietary requirements being stored.`,
        "attestation",
      );
      return;
    }

    if (props.preview) {
      enterSavedState(celebrate, 0);
      return;
    }

    setLoading(true);

    const body: RsvpSaveBody = {
      rsvps: answered.map((m) => {
        const state = current[m.guestId]!;
        const attending = state.attending === "attending";
        const dietary = attending ? state.dietary : "";
        const dietaryPresets = attending ? state.dietaryPresets : [];
        const hasDietaryData = dietary.trim().length > 0 || dietaryPresets.length > 0;
        const guestId = m.guestId;
        const eventId = props.event.id;
        const status = state.attending!;
        if (!isPlusOne(m)) {
          const dietaryConsent = hasDietaryData && consent.checked();
          return { guestId, eventId, status, dietary, dietaryPresets, dietaryConsent };
        }
        const dietaryConsent = hasDietaryData && attestation.checked();
        const dietaryAttestation = dietaryConsent ? PLUS_ONE_DIETARY_ATTESTATION.version : "";
        const dietaryAttestedName = dietaryConsent ? `${m.firstName} ${m.lastName}`.trim() : "";
        return {
          guestId,
          eventId,
          status,
          dietary,
          dietaryPresets,
          dietaryConsent,
          dietaryAttestation,
          dietaryAttestedName,
        };
      }),
    };

    if (props.answeringAs) body.memberGuestId = props.answeringAs;

    inFlight = new AbortController();
    try {
      const res = await fetch(`${props.apiUrl}/api/rsvp`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: inFlight.signal,
      });

      if (res.status === 200) {
        const data: unknown = await res.json().catch(() => null);
        const rows = isValidRsvpSaveResponse(data) ? data.rsvps : null;
        setLoading(false);
        enterSavedState(celebrate, performance.now() - submittedAt);
        if (rows) props.onSubmitted?.(rows);
        return;
      }

      if (res.status === 401) {
        setError("Your session expired. Please re-enter your code.");
      } else if (res.status === 403) {
        setError(
          (await failureCode(res)) === "rsvp_closed"
            ? "RSVPs have closed for this wedding. Please contact the couple directly."
            : "You're not authorised to RSVP for one of those guests.",
        );
      } else if (res.status === 409) {
        const code = await failureCode(res);
        if (code === "member_required" || code === "member_changed") {
          setError(MEMBER_REQUIRED_COPY);
          props.onMemberRequired?.();
        } else if (code === "plus_one_changed") {
          setError("Your guest's name has changed since this page opened. Please reload the page.");
        } else {
          setError("Something went wrong. Please try again.");
        }
      } else if (res.status === 422) {
        const code = await failureCode(res);
        setError(
          code === "plus_one_dietary_unavailable"
            ? "Your guest's dietary requirements couldn't be saved. Please reload the page and try again."
            : code === "dietary_consent_outdated"
              ? "Your dietary requirements couldn't be saved. Please reload the page and try again."
              : "Something went wrong. Please try again.",
        );
      } else if (res.status === 429) {
        setError("Too many requests. Please try again in a moment.");
      } else {
        setError("Something went wrong. Please try again.");
      }
      setLoading(false);
    } catch (err) {
      if ((err as { name?: string } | undefined)?.name === "AbortError") return;
      setError("Could not connect. Please check your connection.");
      setLoading(false);
    } finally {
      inFlight = null;
    }
  }

  return (
    <>
      <Show when={props.closed}>
        <div
          class="mb-6"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice about the wedding, not the result of anything the guest did.
          role="status"
        >
          <Notice size="sm" tone="info">
            {props.closedOn ? `RSVPs closed on ${props.closedOn}.` : "RSVPs have closed."} This is
            your household&apos;s reply as it stands — please contact the couple directly if
            anything needs to change.
          </Notice>
        </div>
      </Show>

      <Show when={props.preview}>
        <div
          class="mb-6"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice about the wedding, not the result of anything the guest did.
          role="status"
        >
          <Notice size="sm" tone="accent" fill="none">
            Preview — try the RSVP as a guest would. Nothing you send here is saved.
          </Notice>
        </div>
      </Show>

      <form class="flex grow flex-col gap-5" onSubmit={handleSubmit}>
        <For each={eventMembers()}>
          {(member) => {
            const guestId = member.guestId;
            return (
              <fieldset class="border-border m-0 min-w-0 rounded-sm border px-5 pt-0 pb-5">
                <legend class="font-display text-text text-ui-md mb-3 font-normal italic">
                  {member.firstName} {member.lastName}
                  <Show when={answeredBy(priorRsvps, guestId, props.event.id)}>
                    {(name) => (
                      <>
                        {" "}
                        <span class="font-body text-text-muted text-ui-xs block not-italic">
                          Answered by {name()}
                        </span>
                      </>
                    )}
                  </Show>
                  <Show when={guestOf(member)}>
                    {(label) => (
                      <>
                        {" "}
                        <span class="font-body text-text-muted text-ui-xs block not-italic">
                          {label()}
                        </span>
                      </>
                    )}
                  </Show>
                </legend>

                <Show
                  when={!props.closed}
                  fallback={
                    <p class="font-body text-ui-sm border-border text-text rounded-ui-field border px-3 py-2.5 text-center">
                      {answerOnFile(guestId)}
                    </p>
                  }
                >
                  <div class="@container">
                    <div class={ANSWER_PAIR_CLASS}>
                      <Button
                        variant="choice"
                        size="md"
                        class={ANSWER_CLASS}
                        aria-pressed={
                          responses()[guestId]?.attending === "attending" ? "true" : "false"
                        }
                        aria-disabled={locked() ? "true" : undefined}
                        onClick={() => setAttending(guestId, "attending")}
                      >
                        Attending
                      </Button>
                      <Button
                        variant="choice"
                        size="md"
                        class={ANSWER_CLASS}
                        aria-pressed={
                          responses()[guestId]?.attending === "declined" ? "true" : "false"
                        }
                        aria-disabled={locked() ? "true" : undefined}
                        onClick={() => setAttending(guestId, "declined")}
                      >
                        Not attending
                      </Button>
                    </div>
                  </div>
                </Show>

                <Reveal pace="slow" when={showsDietary(guestId)}>
                  <div class="mt-3">
                    <DietaryPresets
                      value={responses()[guestId]?.dietaryPresets ?? []}
                      onChange={(next) => setDietaryPresets(guestId, next)}
                      disabled={locked()}
                      label={`Dietary requirements for ${member.firstName}`}
                      wrap="md"
                    />
                  </div>

                  <Reveal
                    pace="slow"
                    when={
                      responses()[guestId]?.dietaryPresets.includes("other") ||
                      (responses()[guestId]?.dietary.trim().length ?? 0) > 0
                    }
                  >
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
                        disabled={locked()}
                      />
                    </label>
                  </Reveal>
                </Reveal>
              </fieldset>
            );
          }}
        </For>

        <Show when={props.closed && dietaryOnFile()}>
          <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
            Dietary requirements on file are shared with the caterers for this wedding. See our{" "}
            <a href="/privacy/" target="_blank" rel="noopener noreferrer" class={proseLinkClass()}>
              privacy notice
              <span class="sr-only"> (opens in a new tab)</span>
            </a>
            .
          </p>
        </Show>
        <Show when={!props.closed && ownWithDietaryData().length > 0}>
          <Checkbox
            box="native"
            size="sm"
            checked={consent.checked()}
            onChange={consent.setChecked}
            disabled={locked()}
            aria-describedby={refuses("consent") ? errorId : undefined}
            aria-invalid={refuses("consent") ? "true" : undefined}
            label={
              <>
                {GUEST_DIETARY_CONSENT.text(
                  formatNames(ownWithDietaryData().map((m) => m.firstName)),
                )}{" "}
                See our{" "}
                <a
                  href="/privacy/"
                  target="_blank"
                  rel="noopener noreferrer"
                  class={proseLinkClass()}
                >
                  privacy notice
                  <span class="sr-only"> (opens in a new tab)</span>
                </a>
                .
              </>
            }
          />
        </Show>

        <Show when={!props.closed && plusOnesWithDietaryData().length > 0}>
          <Checkbox
            box="native"
            size="sm"
            checked={attestation.checked()}
            onChange={attestation.setChecked}
            disabled={locked()}
            aria-describedby={refuses("attestation") ? errorId : undefined}
            aria-invalid={refuses("attestation") ? "true" : undefined}
            label={
              <>
                {PLUS_ONE_DIETARY_ATTESTATION.text(
                  formatNames(plusOnesWithDietaryData().map((m) => m.firstName)),
                )}{" "}
                See our{" "}
                <a
                  href="/privacy/"
                  target="_blank"
                  rel="noopener noreferrer"
                  class={proseLinkClass()}
                >
                  privacy notice
                  <span class="sr-only"> (opens in a new tab)</span>
                </a>
                .
              </>
            }
          />
        </Show>

        <Show when={error()}>
          <Notice id={errorId} size="inline" tone="danger" alert class="my-1">
            {error()}
          </Notice>
        </Show>

        <p
          class="sr-only"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the same live region as the notices above; `<output>` would make this one line form-associated where they are not.
          role="status"
        >
          {saved() ? `Your RSVP for ${props.event.name} has been saved.` : ""}
        </p>

        <Show when={blockedByMember() && !props.closed}>
          <p class="text-text-muted text-ui-sm" id="rsvp-member-required">
            {MEMBER_REQUIRED_COPY}
          </p>
        </Show>

        <div class="border-border bg-surface sticky bottom-0 -mx-6 mt-auto flex gap-3 border-t px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:pb-4">
          <Button
            variant="quiet"
            type="button"
            class={ANSWER_CLASS}
            ref={dismissRef}
            onClick={() => props.onClose()}
            disabled={(loading() || saved()) && !props.closed}
          >
            {props.closed ? "Close" : "Cancel"}
          </Button>
          <Show when={!props.closed}>
            <button
              type="submit"
              class={[
                `border-gold font-body text-gold-ink hover:bg-gold hover:text-on-gold disabled:hover:text-gold-ink text-ui-sm tracking-ui-normal rounded-ui-control transition-ui-colors border bg-transparent px-5 py-2 font-medium duration-(--dur-fast) ease-(--ease-out) disabled:cursor-not-allowed disabled:hover:bg-transparent ${ANSWER_CLASS}`,
                {
                  "opacity-40": loading() || blockedByMember(),
                  "cursor-pointer": !saved(),
                  "cursor-default": saved(),
                },
              ]}
              disabled={loading()}
              aria-describedby={blockedByMember() ? "rsvp-member-required" : undefined}
              aria-disabled={saved() || blockedByMember() ? "true" : undefined}
            >
              {saved() ? "Saved" : loading() ? "Saving…" : "Save"}
            </button>
          </Show>
        </div>
      </form>
    </>
  );
}
