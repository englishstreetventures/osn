import { GUEST_RSVP_CONSENT, PLUS_ONE_RSVP_ATTESTATION } from "@cire/dietary";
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
  untrack,
} from "solid-js";

import { isPlusOne } from "./plus-one";
import {
  answerItems,
  consentRefusal,
  consentWords,
  coverage,
  differsFromShown,
  householdRows,
  outOfStep,
  personRows,
  readAnswers,
  readQuestions,
  removesAnswersOf,
  removesHouseholdAnswers,
  rowsOnFile,
  shownRows,
  textFault,
  type AnswerForm,
  type AnswerItem,
  type Draft,
  type Drafts,
  type RsvpQuestion,
  type StoredAnswer,
} from "./rsvp-answers";
import { hasHouseholdResponded } from "./rsvp-responded";
import { savedDwellMs } from "./rsvp-saved";
import { RsvpAnswersOnFile, RsvpQuestions } from "./RsvpQuestions";
import type { EventSummary, FamilyMember, RsvpSummary } from "./types";
import { isValidRsvpSaveResponse } from "./utils";

const ANSWER_PAIR_CLASS = "flex gap-2 @max-[16rem]:flex-col";
const ANSWER_CLASS = "min-h-11 flex-1";

export interface RsvpPanelProps {
  event: EventSummary;
  members: ReadonlyArray<FamilyMember>;
  existingRsvps?: ReadonlyArray<RsvpSummary>;
  /**
   * The questions the couple ask at this event, unproven (`readQuestions`).
   * Read as they change: after a refused save the page reads the invite again,
   * and the open form asks what the couple ask now, with what was typed kept.
   */
  questions?: unknown;
  /** The household's answers on file, unproven, for every event (`readAnswers`).
   *  Read as they change, like `questions`. */
  answers?: unknown;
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
   * dietary choices stay on show but disabled, the meal choice and answers on
   * file are written out with no Clear, and the consent box gives way to a line
   * saying who can see what is on file, and whom to ask to change it.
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
  /** A save landed: the household's replies, and its answers (unproven), as
   *  they now stand for every event. */
  onSubmitted?: (updated: RsvpSummary[], answers: unknown) => void;
  /**
   * The couple's questions are not the ones this form asks: a save was refused
   * for it (409 `question_changed`), or came back with answers the form cannot
   * place. The page reads the invite again; resolves true once `questions` and
   * `answers` hold what it read.
   */
  onQuestionsChanged?: () => Promise<boolean>;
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
  consentVersion: string;
  rsvps: readonly object[];
  answers?: readonly AnswerItem[];
  memberGuestId?: string;
}

const MEMBER_REQUIRED_COPY = "Choose who you are under the welcome above, then reply.";
const QUESTIONS_CHANGED = "The questions have changed since you opened this.";
const TRY_AGAIN = "Something went wrong. Please try again.";
const TOO_MUCH = "There is too much here to save at once. Please contact the couple.";
const LEGEND = "font-display text-text text-ui-md mb-3 font-normal italic";
const QUESTIONS = "border-border/60 mt-5 border-t pt-4";
const CARD = "border-border m-0 min-w-0 rounded-sm border px-5 pt-0 pb-5";

const NOT_SAVED_ANSWERS = "Your answers couldn't be saved. Please reload the page and try again.";
const UNPROCESSABLE = new Map([
  [
    "plus_one_dietary_unavailable",
    "Your guest's dietary requirements couldn't be saved. Please reload the page and try again.",
  ],
  [
    "dietary_consent_outdated",
    "Your dietary requirements couldn't be saved. Please reload the page and try again.",
  ],
  ["answer_invalid", NOT_SAVED_ANSWERS],
  ["consent_required", NOT_SAVED_ANSWERS],
]);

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

interface MemberState {
  attending: Attending;
  dietary: string;
  dietaryPresets: readonly string[];
}

const TICK = "consent";

/**
 * The RSVP form for one event: a fieldset per invited member, with their dietary
 * requirements and the couple's questions, one for the household, the one
 * consent tick, and a sticky Cancel / Save bar. One of `EventSheet`'s two
 * panels; the sheet supplies the dialog, its theme and its close.
 *
 * What is on file (`existingRsvps`, `answers`) is read as it changes, so a
 * refresh reaches the open form. Once a save lands it is held still, so nothing
 * moves while the guest reads that it saved, unless the deadline passes then.
 */
export function RsvpPanel(props: RsvpPanelProps) {
  const eventMembers = createMemo(() =>
    props.members.filter((m) => m.eventIds.includes(props.event.id)),
  );

  const [loading, setLoading] = createSignal(false);
  const [saved, setSaved] = createSignal(false);

  const still = () => saved() && !props.closed;
  const repliesOnFile = createMemo<readonly RsvpSummary[]>((held) =>
    still() && held ? held : (props.existingRsvps ?? []),
  );
  const questions = createMemo<readonly RsvpQuestion[]>((held) =>
    still() && held ? held : readQuestions({ questions: props.questions }),
  );
  const answersHere = (value: unknown): StoredAnswer[] =>
    readAnswers(value).filter((a) => a.eventId === props.event.id);
  const answersOnFile = createMemo<readonly StoredAnswer[]>((held) =>
    still() && held ? held : answersHere(props.answers),
  );

  function initialResponses() {
    const map: Record<string, MemberState> = {};
    const prior = repliesOnFile();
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
      };
    }
    return map;
  }

  const [responses, setResponses] = createSignal<Record<string, MemberState>>(
    untrack(initialResponses),
  );

  const rowOnFile = (guestId: string) =>
    repliesOnFile().find((r) => r.guestId === guestId && r.eventId === props.event.id);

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

  const holdsDietary = (guestId: string): boolean => {
    const state = responses()[guestId];
    return (
      state !== undefined && (state.dietary.trim().length > 0 || state.dietaryPresets.length > 0)
    );
  };

  const [drafts, setDrafts] = createSignal<Drafts>(new Map());
  const form = createMemo<AnswerForm>(() => ({
    members: eventMembers(),
    questions: questions(),
    answers: answersOnFile(),
    drafts: drafts(),
    choice: (guestId) => responses()[guestId]?.attending ?? null,
    onFile: (guestId) => rowOnFile(guestId)?.status,
    hasDietary: holdsDietary,
    answeringAs: props.answeringAs ?? null,
  }));
  const householdAsked = createMemo(() => householdRows(form()));
  const householdOnFile = createMemo(() => rowsOnFile(form(), null));

  const covered = createMemo(() => coverage(form()));
  const coveredIds = createMemo(() =>
    [...covered().own, ...covered().plusOnes].map((m) => m.guestId),
  );
  const [error, setErrorText] = createSignal<string | null>(null);
  const [refused, setRefused] = createSignal<string | null>(null);
  const setError = (text: string | null, control: string | null = null) => {
    setErrorText(text);
    setRefused(control);
  };
  const errorId = createUniqueId();
  const fault = () => {
    const key = refused();
    return key === null ? null : { key, errorId };
  };

  const [ticked, setTicked] = createSignal(false);
  let tickOffered = false;
  createEffect(
    () => ({
      people: coveredIds(),
      asked: coveredIds().filter((id) => rowOnFile(id)?.consentCurrent !== true),
    }),
    (now, was) => {
      if (refused() === TICK && String(now.people) !== String(was?.people)) setError(null);
      if (tickOffered) {
        if (now.asked.some((id) => !was?.asked.includes(id))) setTicked(false);
        return;
      }
      if (now.people.length === 0) return;
      tickOffered = true;
      setTicked(now.asked.length === 0);
    },
  );

  const sharedOnFile = () => {
    const attending = eventMembers().filter((m) => rowOnFile(m.guestId)?.status === "attending");
    const answered =
      attending.some((m) => rowsOnFile(form(), m.guestId).length > 0) ||
      (attending.length > 0 && householdOnFile().length > 0);
    if (dietaryOnFile()) {
      return answered ? "Dietary requirements, meal choices and answers" : "Dietary requirements";
    }
    return answered ? "Meal choices and answers" : null;
  };

  const guestOf = (member: FamilyMember): string | null => {
    if (!isPlusOne(member)) return null;
    const inviter = props.members.find((m) => m.guestId === member.plusOneOf);
    return inviter ? `${inviter.firstName}'s guest` : "Guest";
  };

  createEffect(
    () => loading() || saved(),
    (now) => {
      props.onBusyChange?.(now);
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
    if (locked()) return;
    setResponses((prev) => ({
      ...prev,
      [guestId]: { ...prev[guestId]!, attending },
    }));
  }

  function setDietary(guestId: string, dietary: string) {
    if (locked()) return;
    setResponses((prev) => ({
      ...prev,
      [guestId]: { ...prev[guestId]!, dietary },
    }));
  }

  function setDietaryPresets(guestId: string, dietaryPresets: readonly string[]) {
    if (locked()) return;
    setResponses((prev) => ({
      ...prev,
      [guestId]: { ...prev[guestId]!, dietaryPresets },
    }));
  }

  function setAnswer(key: string, draft: Draft | undefined) {
    if (refused() === key) setError(null);
    setDrafts((prev) => {
      const next = new Map(prev);
      if (draft === undefined) next.delete(key);
      else next.set(key, draft);
      return next;
    });
  }

  const busy = () => loading() || saved();

  function setTick(next: boolean) {
    if (busy()) return;
    setTicked(next);
    if (refused() === TICK) setError(null);
  }

  const locked = () => busy() || (props.closed ?? false);
  const blockedByMember = () => props.memberRequired === true && props.preview !== true;

  let dismissRef: HTMLButtonElement | undefined;
  createEffect(
    () => props.closed ?? false,
    (nowClosed, wasClosed) => {
      const justClosed = nowClosed && wasClosed === false;
      if (!justClosed) return;
      setResponses(initialResponses());
      setDrafts(new Map());
      if (!dismissRef || props.active === false) return;
      const active = document.activeElement;
      if (!active || active === document.body) dismissRef.focus();
    },
  );

  const householdShown = () =>
    props.closed
      ? householdOnFile().length > 0
      : householdAsked().length > 0 || removesHouseholdAnswers(form());

  let celebrationOwed = false;

  function land(data: unknown, shown: ReturnType<typeof shownRows>, requestMs: number) {
    const rows = isValidRsvpSaveResponse(data) ? data.rsvps : null;
    setLoading(false);
    if (!rows) {
      enterSavedState(celebrationOwed, requestMs);
      return;
    }
    const answers = (data as { answers?: unknown }).answers;
    const now = answersHere(answers);
    const differs = differsFromShown(shown, now);
    if (differs === null) {
      enterSavedState(celebrationOwed, requestMs);
    } else {
      setDrafts(new Map());
      setError(differs);
    }
    const behind = outOfStep(questions(), now);
    props.onSubmitted?.(rows, answers);
    if (behind) void props.onQuestionsChanged?.();
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError(null);

    const submittedAt = performance.now();

    if (busy()) return;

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
    const wasComplete = hasHouseholdResponded(props.event, props.members, repliesOnFile());

    const shown = shownRows(form());
    const unfit = textFault(shown);
    if (unfit) {
      setError(unfit.words, unfit.key);
      return;
    }
    const people = covered();
    const named = new Set(coveredIds());
    if (named.size > 0 && !ticked()) {
      setError(consentRefusal(people), TICK);
      return;
    }
    celebrationOwed ||= nowComplete && !wasComplete;

    if (props.preview) {
      enterSavedState(celebrationOwed, 0);
      return;
    }

    setLoading(true);

    const answers = answerItems(form(), people);
    const clearedFor = new Set(answers.flatMap((a) => ("clear" in a ? [a.guestId] : [])));
    const body: RsvpSaveBody = {
      consentVersion: GUEST_RSVP_CONSENT.version,
      rsvps: answered.map((m) => {
        const state = current[m.guestId]!;
        const attending = state.attending === "attending";
        const dietaryConsent = named.has(m.guestId);
        const reply = {
          guestId: m.guestId,
          eventId: props.event.id,
          status: state.attending!,
          dietary: attending ? state.dietary : "",
          dietaryPresets: attending ? state.dietaryPresets : [],
          dietaryConsent,
        };
        if (!isPlusOne(m)) return reply;
        const names = dietaryConsent || !attending || clearedFor.has(m.guestId);
        return {
          ...reply,
          dietaryAttestation: dietaryConsent ? PLUS_ONE_RSVP_ATTESTATION.version : "",
          dietaryAttestedName: names ? `${m.firstName} ${m.lastName}`.trim() : "",
        };
      }),
    };
    if (answers.length > 0) body.answers = answers;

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
        land(data, shown, performance.now() - submittedAt);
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
        } else if (code === "question_changed") {
          const read = (await props.onQuestionsChanged?.()) === true;
          const next = read
            ? "Please check your answers and save again."
            : "Please reload the page.";
          setError(`${QUESTIONS_CHANGED} ${next}`);
        } else {
          setError(TRY_AGAIN);
        }
      } else if (res.status === 422) {
        setError(UNPROCESSABLE.get((await failureCode(res)) ?? "") ?? TRY_AGAIN);
      } else if (res.status === 413) {
        setError(TOO_MUCH);
      } else if (res.status === 400) {
        setError((await failureCode(res)) === "too_many_answers" ? TOO_MUCH : TRY_AGAIN);
      } else if (res.status === 429) {
        setError("Too many requests. Please try again in a moment.");
      } else {
        setError(TRY_AGAIN);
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
        <div>
          <div class="flex flex-col gap-5">
            <For each={eventMembers()}>
              {(member) => {
                const guestId = member.guestId;
                const asked = createMemo(() => personRows(form(), guestId));
                const onFile = createMemo(() => rowsOnFile(form(), guestId));
                return (
                  <fieldset class={CARD}>
                    <legend class={LEGEND}>
                      {member.firstName} {member.lastName}
                      <Show when={answeredBy(repliesOnFile(), guestId, props.event.id)}>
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
                          disabled={props.closed}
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
                            readonly={busy()}
                            disabled={props.closed}
                          />
                        </label>
                      </Reveal>

                      <Show
                        when={props.closed}
                        fallback={
                          <Show when={asked().length > 0}>
                            <div class={QUESTIONS}>
                              <RsvpQuestions
                                rows={asked()}
                                locked={busy()}
                                fault={fault()}
                                onAnswer={setAnswer}
                              />
                            </div>
                          </Show>
                        }
                      >
                        <Show when={onFile().length > 0}>
                          <div class={QUESTIONS}>
                            <RsvpAnswersOnFile
                              rows={onFile()}
                              note={
                                rowOnFile(guestId)?.status === "maybe"
                                  ? "The couple can't see these while this reply is undecided."
                                  : undefined
                              }
                            />
                          </div>
                        </Show>
                      </Show>
                    </Reveal>

                    <RemovalLine
                      when={!props.closed && removesAnswersOf(form(), guestId)}
                      words={`Saving this reply removes ${member.firstName}'s meal choice and answers.`}
                      class="mt-3"
                    />
                  </fieldset>
                );
              }}
            </For>
          </div>

          <Reveal pace="slow" when={householdShown()}>
            <fieldset class={`${CARD} mt-5`}>
              <legend class={LEGEND}>For your household</legend>
              <Show
                when={props.closed}
                fallback={
                  <>
                    <RsvpQuestions
                      rows={householdAsked()}
                      locked={busy()}
                      fault={fault()}
                      onAnswer={setAnswer}
                    />
                    <RemovalLine
                      when={removesHouseholdAnswers(form())}
                      words="Saving this reply removes your household's answers."
                    />
                  </>
                }
              >
                <RsvpAnswersOnFile
                  rows={householdOnFile()}
                  note={
                    eventMembers().some((m) => rowOnFile(m.guestId)?.status === "attending")
                      ? undefined
                      : "The couple can't see these while nobody is coming."
                  }
                />
              </Show>
            </fieldset>
          </Reveal>
        </div>

        <Show when={props.closed ? sharedOnFile() : null}>
          {(what) => (
            <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
              {`${what()} on file are shared with the couple, their caterers and the venue. To change or remove any of it, ask the couple, or ask us: see our `}
              <PrivacyNoticeLink />.
            </p>
          )}
        </Show>

        <Show when={!props.closed && coveredIds().length > 0}>
          <Checkbox
            box="native"
            size="sm"
            checked={ticked()}
            onChange={setTick}
            aria-describedby={refused() === TICK ? errorId : undefined}
            aria-invalid={refused() === TICK ? "true" : undefined}
            label={
              <>
                {`${consentWords(covered())} See our `}
                <PrivacyNoticeLink />.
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
            <Button
              type="submit"
              variant="cta"
              class={
                saved()
                  ? // oxlint-disable-next-line shadcn/no-restyle -- "Saved" is a confirmation to read for its dwell, so it stays at full strength while it is locked; every other locked `cta` fades.
                    `${ANSWER_CLASS} aria-disabled:cursor-default aria-disabled:opacity-100`
                  : ANSWER_CLASS
              }
              aria-describedby={blockedByMember() ? "rsvp-member-required" : undefined}
              aria-disabled={busy() || blockedByMember() ? "true" : undefined}
            >
              {saved() ? "Saved" : loading() ? "Saving…" : "Save"}
            </Button>
          </Show>
        </div>
      </form>
    </>
  );
}

function PrivacyNoticeLink() {
  return (
    <a href="/privacy/" target="_blank" rel="noopener noreferrer" class={proseLinkClass()}>
      privacy notice
      <span class="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function RemovalLine(props: { when: boolean; words: string; class?: string }) {
  return (
    <div aria-live="polite">
      <Reveal pace="slow" when={props.when}>
        <Notice size="inline" tone="warn" class={props.class}>
          {props.words}
        </Notice>
      </Reveal>
    </div>
  );
}
