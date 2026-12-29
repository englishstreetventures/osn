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
  onSettled,
  Show,
  For,
  untrack,
} from "solid-js";

import { isPlusOne } from "./plus-one";
import {
  consentRefusal,
  consentWords,
  coverage,
  householdRows,
  keepRows,
  outOfStep,
  personRows,
  readAnswers,
  readQuestions,
  removesAnswersOf,
  removesHouseholdAnswers,
  rowsOnFile,
  shownRows,
  textFault,
  isAnswerOf,
  type AnswerForm,
  type AnswerRow,
  type Dietary,
  type Draft,
  type Drafts,
  type RsvpQuestion,
  type StoredAnswer,
} from "./rsvp-answers";
import { hasHouseholdResponded } from "./rsvp-responded";
import {
  asksAnew,
  expectedAfter,
  postSave,
  samePresets,
  saveBody,
  saveStands,
  whatMoved,
  type Expected,
  type RsvpSaveBody,
  type SaveOutcome,
} from "./rsvp-save";
import { savedDwellMs } from "./rsvp-saved";
import { RsvpAnswersOnFile, RsvpQuestions } from "./RsvpQuestions";
import { trackHeight } from "./track-height";
import type { EventSummary, FamilyMember, RsvpSummary, StoredReplies } from "./types";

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
  /**
   * A save landed, the host preview's included, whether or not the sheet is
   * still open: the event's name, for the page to say aloud once no sheet is
   * (`createRsvpSavedStatus`). It is the one spoken confirmation: the toast
   * raised with it is silent, and the sheet has no live region of its own for
   * it.
   */
  onSaved?: (eventName: string) => void;
  /**
   * Whether the page still shows the household `members` are of. Asked when a
   * save ends after its sheet has closed: how it ended is then a toast, and
   * for a household that has gone, nothing. Absent: it does.
   */
  isShowing?: (members: readonly FamilyMember[]) => boolean;
  /**
   * A save landed: the household's replies, and its answers (unproven), as they
   * now stand for every event, with the members the page had when Save was
   * pressed. Called too when the sheet has closed meanwhile, which does not stop
   * a save.
   */
  onSubmitted?: (
    updated: RsvpSummary[],
    answers: unknown,
    members: readonly FamilyMember[],
  ) => void;
  /**
   * The page's copy of the invite may not be what is stored: a save was refused
   * for it, its outcome never came back, it brought answers the form cannot
   * place (`behind` names them), or Save was pressed with nothing changed. The
   * page reads the invite again; resolves with the replies and answers it now
   * holds, or null when it could not.
   */
  onReread?: (behind?: readonly string[]) => Promise<StoredReplies | null>;
  /** Runs one save after the page's earlier ones have ended, so an older save
   *  never lands on top of a newer one. Absent: at once. */
  takeTurn?: <T>(work: () => Promise<T>) => Promise<T>;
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

type Attending = "attending" | "declined";

interface ReplyDraft {
  attending?: Attending;
  dietary?: string;
  dietaryPresets?: readonly string[];
}

const MEMBER_REQUIRED_COPY = "Choose who you are under the welcome above, then reply.";
const QUESTIONS_CHANGED = "The questions have changed since you opened this.";
const TRY_AGAIN = "Something went wrong. Please try again.";
const NO_CONNECTION = "Could not connect. Please check your connection.";
const SAVE_AGAIN = "Your changes aren't saved yet. Please save again.";
const REPLY_CHANGED =
  "Something here was changed while this page was open. Please reload the page.";
const TOO_MUCH = "There is too much here to save at once. Please contact the couple.";
const LEGEND = "font-display text-text text-ui-md mb-3 font-normal wrap-anywhere italic";
const QUESTIONS = "border-border/60 mt-5 border-t pt-4";
const CLEAR_OF_BAR =
  "[&>:not(:last-child)_:is(button,input,a)]:scroll-mb-[calc(var(--sheet-foot,0px)+0.5rem)]";
const CARD = "border-border m-0 min-w-0 rounded-sm border px-5 pt-0 pb-5 max-[20rem]:px-3";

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

function refusalWords({ status, code }: Extract<SaveOutcome, { kind: "refused" }>): string {
  switch (status) {
    case 401:
      return "Your session expired. Please re-enter your code.";
    case 403:
      return code === "rsvp_closed"
        ? "RSVPs have closed for this wedding. Please contact the couple directly."
        : "You're not authorised to RSVP for one of those guests.";
    case 409:
      return code === "plus_one_changed"
        ? "Your guest's name has changed since this page opened. Please reload the page."
        : TRY_AGAIN;
    case 413:
      return TOO_MUCH;
    case 422:
      return UNPROCESSABLE.get(code ?? "") ?? TRY_AGAIN;
    case 429:
      return "Too many requests. Please try again in a moment.";
    default:
      return status === 400 && code === "too_many_answers" ? TOO_MUCH : TRY_AGAIN;
  }
}

const WORDS_WHEN_BEHIND = new Map<string, (moved: readonly string[] | null) => string>([
  [
    "question_changed",
    (moved) =>
      moved === null
        ? `${QUESTIONS_CHANGED} Please reload the page.`
        : [QUESTIONS_CHANGED, ...moved, "Please check your answers and save again."].join(" "),
  ],
  ["reply_changed", (moved) => (moved === null ? REPLY_CHANGED : [...moved, SAVE_AGAIN].join(" "))],
  [
    "answer_invalid",
    (moved) =>
      moved === null || moved.length === 0 ? NOT_SAVED_ANSWERS : [...moved, SAVE_AGAIN].join(" "),
  ],
]);

const TICK = "consent";

interface Press {
  eventName: string;
  body: RsvpSaveBody | null;
  expected: Expected;
  members: readonly FamilyMember[];
  questions: readonly RsvpQuestion[];
  at: number;
  onSubmitted: RsvpPanelProps["onSubmitted"];
  onReread: RsvpPanelProps["onReread"];
  onSaved: RsvpPanelProps["onSaved"];
  isShowing: RsvpPanelProps["isShowing"];
  onMemberRequired: RsvpPanelProps["onMemberRequired"];
}

/**
 * The RSVP form for one event: a fieldset per invited member, with their dietary
 * requirements and the couple's questions, one for the household, the one
 * consent tick, and a sticky Cancel / Save bar. One of `EventSheet`'s two
 * panels; the sheet supplies the dialog, its theme and its close.
 *
 * What is on file (`existingRsvps`, `answers`) is read as it changes, and the
 * form holds only what the guest changed over it, so a refresh reaches every
 * part they left alone. Once a save lands it is held still, so nothing moves
 * while the guest reads that it saved, unless the deadline passes then.
 *
 * What a save sends, and what it is checked against, is `rsvp-save.ts`.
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

  const rowsHere = createMemo(
    () =>
      new Map(
        repliesOnFile()
          .filter((r) => r.eventId === props.event.id)
          .map((r) => [r.guestId, r]),
      ),
  );
  const rowOnFile = (guestId: string) => rowsHere().get(guestId);

  const [replyDrafts, setReplyDrafts] = createSignal<ReadonlyMap<string, ReplyDraft>>(new Map());
  const choiceOf = (guestId: string): Attending | null => {
    const given = replyDrafts().get(guestId)?.attending ?? rowOnFile(guestId)?.status;
    return given === "attending" || given === "declined" ? given : null;
  };
  const dietaryTextOf = (guestId: string): string =>
    replyDrafts().get(guestId)?.dietary ?? rowOnFile(guestId)?.dietary ?? "";
  const dietaryPresetsOf = (guestId: string): readonly string[] =>
    replyDrafts().get(guestId)?.dietaryPresets ?? rowOnFile(guestId)?.dietaryPresets ?? [];

  function showsDietary(guestId: string): boolean {
    if (!props.closed) return choiceOf(guestId) === "attending";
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

  const [drafts, setDrafts] = createSignal<Drafts>(new Map());
  const form = createMemo<AnswerForm>(() => ({
    members: eventMembers(),
    questions: questions(),
    answers: answersOnFile(),
    drafts: drafts(),
    choice: choiceOf,
    onFile: rowOnFile,
    dietary: (guestId): Dietary => ({
      text: dietaryTextOf(guestId),
      presets: dietaryPresetsOf(guestId),
    }),
    answeringAs: props.answeringAs ?? null,
  }));
  const householdAsked = createMemo<readonly AnswerRow[]>((held) =>
    keepRows(held, householdRows(form())),
  );
  const householdOnFile = createMemo(() => (props.closed ? rowsOnFile(form(), null) : []));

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
  let agreed: ReadonlySet<string> = new Set();
  createEffect(
    () => ({
      people: coveredIds(),
      asked: asksAnew(form(), covered()),
      names: new Map(eventMembers().map((m) => [m.guestId, `${m.firstName}\n${m.lastName}`])),
    }),
    (now, was) => {
      if (untrack(refused) === TICK && String(now.people) !== String(was?.people)) setError(null);
      const renamed = [...now.names.keys()].filter(
        (id) => was?.names.has(id) && was.names.get(id) !== now.names.get(id),
      );
      if (renamed.length > 0) dropDraftsOf(renamed);
      const agrees = (id: string) => agreed.has(id) && !renamed.includes(id);
      agreed = new Set(now.people.filter(agrees));
      if (tickOffered) {
        if (now.asked.some((id) => !agreed.has(id) && !renamed.includes(id))) setTicked(false);
        return;
      }
      if (now.people.length === 0) return;
      tickOffered = true;
      setTicked(now.asked.length === 0);
    },
  );

  function dropDraftsOf(guestIds: readonly string[]) {
    setReplyDrafts((held) => new Map([...held].filter(([id]) => !guestIds.includes(id))));
    setDrafts(
      (held) => new Map([...held].filter(([key]) => !guestIds.some((id) => isAnswerOf(key, id)))),
    );
  }

  function dropDrafts() {
    setReplyDrafts(new Map());
    setDrafts(new Map());
    agreed = new Set();
  }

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

  let mounted = true;
  onCleanup(() => {
    mounted = false;
  });

  let dwellTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (dwellTimer !== undefined) clearTimeout(dwellTimer);
  });

  function confirmSaved(eventName: string, onSaved: RsvpPanelProps["onSaved"]) {
    toast.success(`Your RSVP for ${eventName} has been saved.`, { politeness: "off" });
    onSaved?.(eventName);
  }

  function enterSavedState(celebrate: boolean, requestMs: number) {
    setSaved(true);
    confirmSaved(props.event.name, props.onSaved);
    dwellTimer = setTimeout(() => {
      dwellTimer = undefined;
      if (celebrate) props.onConfirmed?.();
      props.onClose();
    }, savedDwellMs(requestMs));
  }

  function changeReply(guestId: string, part: ReplyDraft) {
    if (locked()) return;
    const onFile = rowOnFile(guestId);
    setReplyDrafts((held) => {
      const draft = { ...held.get(guestId), ...part };
      if (draft.attending === onFile?.status) delete draft.attending;
      if (draft.dietary === (onFile?.dietary ?? "")) delete draft.dietary;
      if (samePresets(draft.dietaryPresets ?? [], onFile?.dietaryPresets ?? [])) {
        delete draft.dietaryPresets;
      }
      return new Map(held).set(guestId, draft);
    });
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
    agreed = new Set(next ? coveredIds() : []);
    setTicked(next);
    if (refused() === TICK) setError(null);
  }

  const locked = () => busy() || (props.closed ?? false);
  const blockedByMember = () => props.memberRequired === true && props.preview !== true;

  let bar: HTMLDivElement | undefined;
  onSettled(() => trackHeight(bar, bar?.parentElement, "--sheet-foot"));

  let dismissRef: HTMLButtonElement | undefined;
  createEffect(
    () => props.closed ?? false,
    (nowClosed, wasClosed) => {
      const justClosed = nowClosed && wasClosed === false;
      if (!justClosed) return;
      dropDrafts();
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

  const isGone = (press: Press) => !mounted && press.isShowing?.(press.members) === false;

  function endAsSaved(press: Press) {
    if (!mounted) {
      confirmSaved(press.eventName, press.onSaved);
      return;
    }
    setLoading(false);
    enterSavedState(celebrationOwed, performance.now() - press.at);
  }

  function fail(words: string) {
    if (!mounted) {
      toast.error(words);
      return;
    }
    setError(words);
    setLoading(false);
  }

  function land(press: Press, now: StoredReplies) {
    const moved = whatMoved(press.expected, now, "all", props.closed);
    if (moved.length === 0) {
      endAsSaved(press);
      return;
    }
    dropDrafts();
    fail(moved.join(" "));
  }

  function refuse(press: Press, refusal: Extract<SaveOutcome, { kind: "refused" }>) {
    if (refusal.code === "member_required" || refusal.code === "member_changed") {
      fail(MEMBER_REQUIRED_COPY);
      press.onMemberRequired?.();
    } else {
      fail(refusalWords(refusal));
    }
  }

  async function end(press: Press) {
    const { body, onReread } = press;
    if (body === null) {
      const now = await onReread?.();
      if (isGone(press)) return;
      if (now === undefined) endAsSaved(press);
      else if (now === null) fail(TRY_AGAIN);
      else land(press, now);
      return;
    }

    const outcome = await postSave(props.apiUrl, body);
    if (outcome.kind === "stored") {
      const { rsvps, answers } = outcome.now;
      const here = readAnswers(answers).filter((a) => a.eventId === press.expected.eventId);
      const behind = outOfStep(press.questions, here);
      if (!isGone(press)) land(press, outcome.now);
      press.onSubmitted?.(rsvps, answers, press.members);
      if (behind.length > 0) void onReread?.(behind);
      return;
    }

    const { code } = outcome.kind === "refused" ? outcome : { code: undefined };
    const behind = WORDS_WHEN_BEHIND.get(code ?? "");
    const reads = outcome.kind === "unknown" || behind !== undefined;
    const now = reads ? ((await onReread?.()) ?? null) : null;
    if (isGone(press)) return;
    const moved = now === null ? null : whatMoved(press.expected, now, "untouched", props.closed);
    if (behind !== undefined) fail(behind(moved));
    else if (outcome.kind === "refused") refuse(press, outcome);
    else if (now !== null && saveStands(body, now)) land(press, now);
    else if (now === null && outcome.why === "unreadable") endAsSaved(press);
    else fail([outcome.why === "lost" ? NO_CONNECTION : TRY_AGAIN, ...(moved ?? [])].join(" "));
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError(null);

    const at = performance.now();

    if (busy()) return;

    if (props.closed) return;
    if (blockedByMember()) return;

    const now = form();
    if (now.members.every((m) => now.choice(m.guestId) === null)) {
      setError("Please respond for at least one person in your party.");
      return;
    }
    const own = now.members.filter((m) => !isPlusOne(m));
    const nowComplete = own.length > 0 && own.every((m) => now.choice(m.guestId) !== null);
    const wasComplete = hasHouseholdResponded(props.event, props.members, repliesOnFile());

    const unfit = textFault(shownRows(now));
    if (unfit) {
      setError(unfit.words, unfit.key);
      return;
    }
    const people = covered();
    if (coveredIds().length > 0 && !ticked()) {
      setError(consentRefusal(people), TICK);
      return;
    }
    celebrationOwed ||= nowComplete && !wasComplete;

    if (props.preview) {
      enterSavedState(celebrationOwed, 0);
      return;
    }

    setLoading(true);
    const press: Press = {
      eventName: props.event.name,
      body: saveBody(now, people, props.event.id),
      expected: expectedAfter(now, props.event.id),
      members: props.members,
      questions: questions(),
      at,
      onSubmitted: props.onSubmitted,
      onReread: props.onReread,
      onSaved: props.onSaved,
      isShowing: props.isShowing,
      onMemberRequired: props.onMemberRequired,
    };
    const takeTurn = props.takeTurn;
    await (takeTurn ? takeTurn(() => end(press)) : end(press));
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

      <form class={`flex grow flex-col gap-5 ${CLEAR_OF_BAR}`} onSubmit={handleSubmit}>
        <div>
          <div class="flex flex-col gap-5">
            <For each={eventMembers()}>
              {(member) => {
                const guestId = member.guestId;
                const asked = createMemo<readonly AnswerRow[]>((held) =>
                  keepRows(held, personRows(form(), guestId)),
                );
                const onFile = createMemo(() => (props.closed ? rowsOnFile(form(), guestId) : []));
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
                            aria-pressed={choiceOf(guestId) === "attending" ? "true" : "false"}
                            aria-disabled={locked() ? "true" : undefined}
                            onClick={() => changeReply(guestId, { attending: "attending" })}
                          >
                            Attending
                          </Button>
                          <Button
                            variant="choice"
                            size="md"
                            class={ANSWER_CLASS}
                            aria-pressed={choiceOf(guestId) === "declined" ? "true" : "false"}
                            aria-disabled={locked() ? "true" : undefined}
                            onClick={() => changeReply(guestId, { attending: "declined" })}
                          >
                            Not attending
                          </Button>
                        </div>
                      </div>
                    </Show>

                    <Reveal pace="slow" when={showsDietary(guestId)}>
                      <div class="mt-3">
                        <DietaryPresets
                          value={dietaryPresetsOf(guestId)}
                          onChange={(next) => changeReply(guestId, { dietaryPresets: next })}
                          disabled={props.closed}
                          label={`Dietary requirements for ${member.firstName}`}
                          wrap
                        />
                      </div>

                      <Reveal
                        pace="slow"
                        when={
                          dietaryPresetsOf(guestId).includes("other") ||
                          dietaryTextOf(guestId).trim().length > 0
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
                            value={dietaryTextOf(guestId)}
                            onInput={(e) =>
                              changeReply(guestId, { dietary: e.currentTarget.value })
                            }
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
                            <div class={`${QUESTIONS} pb-2`}>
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
              <span class="wrap-anywhere">
                {`${consentWords(covered())} See our `}
                <PrivacyNoticeLink />.
              </span>
            }
          />
        </Show>

        <Show when={blockedByMember() && !props.closed}>
          <p class="text-text-muted text-ui-sm" id="rsvp-member-required">
            {MEMBER_REQUIRED_COPY}
          </p>
        </Show>

        <div
          ref={(el) => (bar = el)}
          class="border-border bg-surface sticky bottom-0 -mx-6 mt-auto flex flex-wrap gap-3 border-t px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-[20rem]:static md:pb-4"
        >
          <Show when={error()}>
            <div
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a long refusal scrolls in here, and a box that scrolls has no keyboard unless it takes focus (WCAG 2.1.1), as the sheet's own scrollport does.
              tabindex="0"
              class="max-h-[min(6rem,12dvh)] w-full overflow-y-auto"
            >
              <Notice id={errorId} size="inline" tone="danger" alert class="wrap-anywhere">
                {error()}
              </Notice>
            </div>
          </Show>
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
        <Notice size="inline" tone="warn" class={`wrap-anywhere ${props.class ?? ""}`}>
          {props.words}
        </Notice>
      </Reveal>
    </div>
  );
}
