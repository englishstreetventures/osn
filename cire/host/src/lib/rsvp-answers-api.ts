import type { AuthFetch } from "@shared/rp-auth";

import { apiUrl, redirectToLogin, weddingPath } from "./api";
import { QuestionRefused } from "./rsvp-questions-api";

/** The most rows the API puts in `rsvp-answers.csv` and in `catering.csv`, and
 *  the most answers `GET …/rsvp-answers` lists for one event. */
export const ANSWER_FILE_ROWS = 4_000;

/** One answer the couple may read. A household's has no guest and no guest's
 *  name; exactly one of the three values is set. */
export interface RsvpAnswerRow {
  questionId: string;
  guestId: string | null;
  familyId: string;
  firstName: string | null;
  lastName: string | null;
  familyName: string;
  optionId: string | null;
  textValue: string | null;
  boolValue: boolean | null;
  /** The chosen option has since been taken off the question. */
  optionRetired: boolean;
  answeredBy: "guest" | "household" | "organiser";
}

/** An attending guest in one of the meal's three groups. */
export interface MealGuest {
  guestId: string;
  firstName: string;
  lastName: string;
  familyName: string;
}

/** The guests coming to an event, each in exactly one group. */
export interface MealBuckets {
  questionId: string;
  attending: number;
  /** Every dish on offer, one nobody chose included. */
  confirmed: readonly { optionId: string; label: string; count: number }[];
  /** Guests who hold a dish since taken off the menu. */
  needsReview: readonly (MealGuest & { optionId: string; label: string })[];
  noChoice: readonly MealGuest[];
}

/** One event's answers, as `GET …/rsvp-answers` gives them. */
export interface RsvpAnswersView {
  answers: readonly RsvpAnswerRow[];
  /** False when `answers` was cut at {@link ANSWER_FILE_ROWS}. The meal's
   *  counts are never cut. */
  complete: boolean;
  /** Null while the event asks for no meal. */
  meal: MealBuckets | null;
}

/** Read one event's answers. A 401 goes to sign-in; any other refusal throws
 *  {@link QuestionRefused} with the API's own code, as the questions do. */
export async function readAnswers(
  authFetch: AuthFetch,
  weddingId: string,
  eventId: string,
): Promise<RsvpAnswersView> {
  const path = weddingPath(weddingId, `/rsvp-answers?event=${encodeURIComponent(eventId)}`);
  const res = await authFetch(apiUrl(path));
  if (res.status === 401) redirectToLogin();
  if (!res.ok) {
    const said = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new QuestionRefused(res.status, said?.error ?? "");
  }
  return (await res.json()) as RsvpAnswersView;
}
