import {
  hasHiddenCharacter,
  hasVisibleText,
  MAX_LIVE_OPTIONS_PER_QUESTION,
  MAX_LIVE_QUESTIONS_PER_EVENT,
  MAX_OPTIONS_PER_QUESTION,
  MAX_QUESTIONS_PER_EVENT,
  normaliseRsvpText,
} from "@cire/dietary";
import type { AuthFetch } from "@shared/rp-auth";

import { apiUrl, redirectToLogin, weddingPath } from "./api";
import { type QuestionKind, type QuestionScope, TOO_MANY } from "./record-reply";

/** A choice a question offers, or offered before it was retired. */
export interface QuestionOption {
  id: string;
  label: string;
  sortOrder: number;
  retired: boolean;
  /** Some answer chose it, one the couple may not read included. That fixes its
   *  words and stops a delete. */
  chosen: boolean;
  /** Answers that chose it and that the couple may read. */
  shownCount: number;
}

/** A question as `GET …/rsvp-questions` gives it to the couple. */
export interface RsvpQuestion {
  id: string;
  eventId: string;
  kind: QuestionKind;
  scope: QuestionScope;
  prompt: string;
  sortOrder: number;
  rev: number;
  retired: boolean;
  /** Answers on file. Any answer fixes its words and stops a delete. */
  answerCount: number;
  /** Answers that chose a choice since retired and that the couple may read. */
  retiredSelections: number;
  options: readonly QuestionOption[];
}

/** What a couple fills in to ask something new. */
export interface NewQuestion {
  eventId: string;
  kind: QuestionKind;
  scope: QuestionScope;
  prompt: string;
  options?: readonly string[];
}

/** A refused request: its status, and the reason the API named. */
export class QuestionRefused extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
    this.name = "QuestionRefused";
  }
}

interface QuestionBody {
  question: RsvpQuestion;
}

type Sent =
  | NewQuestion
  | { eventId: string; orderedIds: readonly string[] }
  | { prompt: string }
  | { label: string }
  | { retired: boolean };

async function send<T>(
  authFetch: AuthFetch,
  weddingId: string,
  rest: string,
  method = "GET",
  body?: Sent,
  keepalive = false,
): Promise<T> {
  const res = await authFetch(apiUrl(weddingPath(weddingId, `/rsvp-questions${rest}`)), {
    method,
    ...(body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    ...(keepalive && { keepalive }),
  });
  if (res.status === 401) redirectToLogin();
  if (!res.ok) {
    const said = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new QuestionRefused(res.status, said?.error ?? "");
  }
  return (await res.json()) as T;
}

const enc = encodeURIComponent;
const at = (questionId: string, rest = "") => `/${enc(questionId)}${rest}`;
const option = (questionId: string, optionId: string, rest = "") =>
  at(questionId, `/options/${enc(optionId)}${rest}`);

/** The couple's questions at one wedding. Each write but a delete and a new
 *  order gives back the question as it is stored now. */
export const questionsApi = (authFetch: AuthFetch, weddingId: string) => {
  const call = <T>(rest: string, method?: string, body?: Sent, keepalive?: boolean) =>
    send<T>(authFetch, weddingId, rest, method, body, keepalive);
  const write = async (rest: string, method: string, body?: Sent, keepalive?: boolean) =>
    (await call<QuestionBody>(rest, method, body, keepalive)).question;
  return {
    list: async (eventId: string) =>
      (await call<{ questions: RsvpQuestion[] }>(`?event=${enc(eventId)}`)).questions,
    add: (question: NewQuestion) => write("", "POST", question),
    reorder: (eventId: string, orderedIds: readonly string[]) =>
      call<{ ok: true }>("/order", "PUT", { eventId, orderedIds }),
    reword: (questionId: string, prompt: string) => write(at(questionId), "PATCH", { prompt }),
    setRetired: (questionId: string, retired: boolean) =>
      write(at(questionId, "/retired"), "PUT", { retired }),
    remove: (questionId: string, keepalive: boolean) =>
      call<{ ok: true }>(at(questionId), "DELETE", undefined, keepalive),
    addOption: (questionId: string, label: string) =>
      write(at(questionId, "/options"), "POST", { label }),
    rewordOption: (questionId: string, optionId: string, label: string) =>
      write(option(questionId, optionId), "PATCH", { label }),
    setOptionRetired: (questionId: string, optionId: string, retired: boolean) =>
      write(option(questionId, optionId, "/retired"), "PUT", { retired }),
    removeOption: (questionId: string, optionId: string, keepalive: boolean) =>
      write(option(questionId, optionId), "DELETE", undefined, keepalive),
  };
};

export type QuestionsApi = ReturnType<typeof questionsApi>;

/** Said of a question, and of a choice, whose words an answer has fixed. */
export const QUESTION_ANSWERED =
  "Someone has answered this, so its words stay as they are. To ask something else, retire it and add a new question.";
const OPTION_ANSWERED =
  "Someone has chosen this, so its words stay as they are. You can retire it instead.";

/** Said where an event, or a question, can take no more. */
export const LIMITS = {
  question_limit: `An event asks at most ${MAX_LIVE_QUESTIONS_PER_EVENT} questions at a time. Retire one first.`,
  question_history_limit: `This event has had ${MAX_QUESTIONS_PER_EVENT} questions, the most it can hold. Delete one that nobody answered first.`,
  option_limit: `A question offers at most ${MAX_LIVE_OPTIONS_PER_QUESTION} choices at a time. Retire one first.`,
  option_history_limit: `This question has had ${MAX_OPTIONS_PER_QUESTION} choices, the most it can hold. Delete one that nobody chose first.`,
  meal_exists: "This event already asks for a meal choice. Retire that question first.",
} as const;

const SAID: ReadonlyMap<string, string> = new Map([
  ...Object.entries(LIMITS),
  ["event_not_found", "This event has been deleted. Reload the page."],
  ["question_not_found", "That question has been deleted."],
  ["option_not_found", "That choice has been deleted."],
  ["question_answered", QUESTION_ANSWERED],
  ["option_answered", OPTION_ANSWERED],
  ["options_not_allowed", "This kind of question has no choices."],
  ["payment_required", "Asking guests questions comes with Gold."],
  ["read_only_role", "You have view-only access here, so you can't change the questions."],
]);

const BY_STATUS: ReadonlyMap<number, string> = new Map([
  [400, "That can't be saved as written. Check the words and try again."],
  [413, "That is too long to save. Shorten it and try again."],
  [429, TOO_MANY],
]);

/** Why a request went nowhere, in words for the couple. */
export function refusalWords(error: Error): string {
  const said =
    error instanceof QuestionRefused
      ? (SAID.get(error.code) ?? BY_STATUS.get(error.status))
      : undefined;
  return said ?? "That could not be saved. Please try again.";
}

/** Whether a refusal says the page holds an older list than the API does. */
export const isOutOfDate = (error: Error): boolean =>
  error instanceof QuestionRefused && (error.status === 404 || error.status === 409);

/** Why the words of a question or a choice can't be saved, or null. */
export function wordingFault(typed: string, most: number): string | null {
  const text = normaliseRsvpText(typed);
  if (text === "") return "Write something here first.";
  if (hasHiddenCharacter(text) || !hasVisibleText(text)) {
    return "This has characters we can't store. Please type it again.";
  }
  return text.length > most ? `Keep this to ${most} characters.` : null;
}
