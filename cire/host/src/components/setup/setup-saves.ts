import { apiUrl, type AuthFetch, isAuthExpired, redirectToLogin, weddingPath } from "../../lib/api";
import { landBudget, rereadBudget } from "../../lib/budget-store";
import { ANSWER_REFUSALS } from "../../lib/settings-refusals";
import { settingsSaved } from "../../lib/settings-saved";
import type { WeddingSettings } from "../../lib/settings-store";
import { areTasksWanted, ensureTasks } from "../../lib/tasks-store";
import { normaliseWeddingRole } from "../../lib/wedding-roles";
import type { WeddingSummary } from "../../lib/wedding-summary";
import { ONBOARDING_STEPS, type OnboardingStep } from "./setup-pages";

/** What setup says for a save that failed with no reason of its own. */
export const NOT_SAVED = "That was not saved. Check your connection and try again.";

/** What is said to somebody who is not an owner any more. */
export const OWNERS_ONLY = "Only an owner can set up this wedding.";

/** A save that did not land. */
export interface NotSaved {
  ok: false;
  /** A sentence for the page. */
  message: string;
  /** The API's own name for the refusal, or null where it gave none. */
  code: string | null;
  /** Whether the API may have done it all the same, its answer lost. */
  lost: boolean;
}

/** Where setup has got to: a page, or null once it is finished. */
export type SetupReached = { step: OnboardingStep } | null;

const REFUSALS: ReadonlyMap<unknown, string> = new Map([
  ...ANSWER_REFUSALS,
  ["owner_only_fields", "Only an owner of this wedding can change this."],
  ["forbidden", OWNERS_ONLY],
  ["read_only_role", OWNERS_ONLY],
]);

const notSaved = (lost: boolean, code: unknown = null): NotSaved => ({
  ok: false,
  message: REFUSALS.get(code) ?? NOT_SAVED,
  code: typeof code === "string" ? code : null,
  lost,
});

interface Answer {
  error?: string;
  wedding?: WeddingSummary | WeddingSettings;
  weddings?: WeddingSummary[];
  setup?: SetupReached;
  hosts?: unknown[];
}

type Sent = { ok: true; body: Answer | null } | (NotSaved & { status: number });

async function send(
  authFetch: AuthFetch,
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<Sent> {
  try {
    const res = await authFetch(
      apiUrl(path),
      body === undefined
        ? { method }
        : {
            method,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal,
          },
    );
    if (res.status === 401) {
      redirectToLogin();
      return { ...notSaved(false), status: 401 };
    }
    const answer = (await res.json().catch(() => null)) as Answer | null;
    if (res.ok) return { ok: true, body: answer };
    return { ...notSaved(res.status >= 500, answer?.error), status: res.status };
  } catch (err) {
    if (isAuthExpired(err)) {
      redirectToLogin();
      return { ...notSaved(false), status: 401 };
    }
    return { ...notSaved(true), status: 0 };
  }
}

const WEDDINGS = "/api/organiser/weddings";

const opened = (wedding: WeddingSummary) => {
  const setup = wedding.setup ?? { step: "partner" as const };
  const role = normaliseWeddingRole(wedding.role);
  return { ok: true as const, wedding: { ...wedding, role, setup }, setup };
};

async function seatsOn(authFetch: AuthFetch, weddingId: string): Promise<number | null> {
  const sent = await send(authFetch, "GET", weddingPath(weddingId, "/hosts"));
  return sent.ok && Array.isArray(sent.body?.hosts) ? sent.body.hosts.length : null;
}

/**
 * Makes the wedding, and answers it with its first page after the names: the
 * partner page, also for an API that says nothing of setup.
 *
 * `known` is given on a retry, when an earlier answer was lost: the ids of the
 * weddings there were before the first try. The list is then read first, and a
 * wedding of this name that is not among them is taken up instead, if its setup
 * is still at the partner page and this person, an owner, holds its only seat.
 * Its name, their role and its step prove nothing on their own, since anybody can
 * be seated as an owner of somebody else's wedding. While its seats cannot be
 * read nothing is made, and the answer is `lost`.
 */
export async function createWedding(
  authFetch: AuthFetch,
  displayName: string,
  known?: ReadonlySet<string>,
): Promise<{ ok: true; wedding: WeddingSummary; setup: { step: OnboardingStep } } | NotSaved> {
  if (known) {
    const list = await send(authFetch, "GET", WEDDINGS);
    if (!list.ok) return { ...list, lost: true };
    const alike = (list.body?.weddings ?? []).filter(
      (one) =>
        one.displayName === displayName &&
        !known.has(one.id) &&
        one.role === "owner" &&
        one.setup?.step === "partner",
    );
    const seats = await Promise.all(alike.map(({ id }) => seatsOn(authFetch, id)));
    const made = alike.find((_one, at) => seats[at] === 1);
    if (made) return opened(made);
    if (seats.includes(null)) return notSaved(true);
  }
  const sent = await send(authFetch, "POST", WEDDINGS, { displayName });
  if (!sent.ok) return sent;
  const made = sent.body?.wedding as WeddingSummary | undefined;
  return made ? opened(made) : notSaved(true);
}

/** The answers a page of setup can change. */
export type SetupAnswers = Partial<
  Pick<
    WeddingSettings,
    | "displayName"
    | "country"
    | "weddingMonth"
    | "guestCountEstimate"
    | "currency"
    | "budgetTotalMinor"
  >
>;

/** Money for setup to give the wedding: the API takes it only while the wedding
 *  still holds `from` and has no budget, and saves the rest either way. */
export interface StartingCurrency {
  from: string;
  to: string;
}

/** What one save of setup sends. */
export type SetupSave = SetupAnswers & { startingCurrency?: StartingCurrency };

/** Reads the answers saved so far, for setup alone: a read sent before a save may
 *  answer after it, so only a save writes to the settings the dashboard reads. */
export async function readAnswers(
  authFetch: AuthFetch,
  weddingId: string,
): Promise<{ ok: true; profile: WeddingSettings } | NotSaved> {
  return profileIn(await send(authFetch, "GET", weddingPath(weddingId, "/settings")));
}

/** Saves the answers given and leaves the rest. The profile that comes back also
 *  goes to the settings and the budget the dashboard reads, so it shows no old
 *  number, and a checklist already read, or being read, is read again for a new
 *  month. One that `signal` stops is a save that was lost. */
export async function saveAnswers(
  authFetch: AuthFetch,
  weddingId: string,
  answers: SetupSave,
  signal?: AbortSignal,
): Promise<{ ok: true; profile: WeddingSettings } | NotSaved> {
  const path = weddingPath(weddingId, "/settings");
  const saved = profileIn(await send(authFetch, "PUT", path, answers, signal));
  if (!saved.ok) return saved;
  const { budgetTotalMinor, currency } = saved.profile;
  const rereadsTasks = "weddingMonth" in answers && areTasksWanted(weddingId);
  settingsSaved(weddingId, saved.profile, answers);
  if (rereadsTasks) {
    void ensureTasks(weddingId, authFetch).catch(() => {});
  }
  landBudget(
    weddingId,
    (budget) => ({ ...budget, budgetTotalMinor, currency }),
    () => void rereadBudget(weddingId, authFetch).catch(() => {}),
  );
  return saved;
}

function profileIn(sent: Sent): { ok: true; profile: WeddingSettings } | NotSaved {
  if (!sent.ok) return sent;
  const profile = sent.body?.wedding as WeddingSettings | undefined;
  return profile ? { ok: true, profile } : notSaved(true);
}

const furthest = (a: OnboardingStep, b: OnboardingStep): OnboardingStep =>
  ONBOARDING_STEPS.indexOf(a) > ONBOARDING_STEPS.indexOf(b) ? a : b;

/**
 * Records that the wedding has got to `step`, and answers how far it is: null
 * when a co-owner has finished setup, and never a page before `step`. An API
 * that does not know the step refuses it, or answers an earlier one; the couple
 * go on either way.
 */
export async function reach(
  authFetch: AuthFetch,
  weddingId: string,
  step: OnboardingStep,
): Promise<{ ok: true; setup: SetupReached } | NotSaved> {
  const sent = await send(authFetch, "PUT", weddingPath(weddingId, "/onboarding"), { step });
  if (!sent.ok) return sent.status === 400 ? { ok: true, setup: { step } } : sent;
  const setup = sent.body?.setup;
  if (setup === null) return { ok: true, setup };
  return { ok: true, setup: { step: setup ? furthest(setup.step, step) : step } };
}

/** Finishes setup, whichever page it is on. */
export async function complete(
  authFetch: AuthFetch,
  weddingId: string,
  signal?: AbortSignal,
): Promise<{ ok: true; setup: null } | NotSaved> {
  const path = weddingPath(weddingId, "/onboarding");
  const sent = await send(authFetch, "PUT", path, { completed: true }, signal);
  return sent.ok ? { ok: true, setup: null } : sent;
}
