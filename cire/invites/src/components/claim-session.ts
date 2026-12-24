import { flush, onSettled, type Accessor } from "solid-js";

import { isPlusOne } from "./plus-one";
import type { ClaimResult, EventSummary, FamilyMember, RsvpSummary, StoredReplies } from "./types";
import { isValidClaimResponse } from "./utils";

/** The cookie that marks a browser that has claimed. A hint, never a credential. */
export const CLAIMED_HINT = "cire_claimed";
const CLAIMED_HINT_MAX_AGE = 30 * 24 * 60 * 60;
const REREAD_LIMIT_MS = 8_000;

/**
 * Whether this browser has ever claimed. Exported because the gift list's two
 * surfaces need the same gate for the same reason the restore does. The band on
 * the invite skips its summary read (`GET …/registry/summary`) without it, and
 * the gift page skips its household read (`GET …/registry/mine`). Both reads are
 * credentialed, so on a first-time visitor each is a guaranteed 401, and both
 * surfaces are pages anyone can open (the public invite, and a gift-list link
 * people share), so an ungated read would fire once per page view.
 */
export function hasClaimedHint(): boolean {
  return claimedHintValue() !== null;
}

const PLUS_ONE_SHOWN = "plus-one";

/**
 * Whether the claim that set the hint showed this household the plus-one
 * prompt. The page warms the prompt's chunk beside a restore only when it did,
 * so a household never offered a plus-one does not download it on every visit.
 *
 * Read only when {@link hasClaimedHint} holds. The answer is as of the claim:
 * a household whose plus-one permission changed since then still gets the
 * prompt on a restore, drawn once its chunk arrives.
 */
export function hasPlusOneHint(): boolean {
  return claimedHintValue() === PLUS_ONE_SHOWN;
}

function claimedHintValue(): string | null {
  for (const part of document.cookie.split(";")) {
    const cookie = part.trim();
    if (cookie.startsWith(`${CLAIMED_HINT}=`)) return cookie.slice(CLAIMED_HINT.length + 1);
  }
  return null;
}

/**
 * Fired on `window` whenever this browser's household session CHANGES — a claim
 * landing ({@link noteClaimed}) or an explicit sign-out ({@link signOut}).
 *
 * The guest page is several ISLANDS, not one app. `InvitePage` holds the claim
 * and welcome panel (`LoginSection`), which fires this on a claim and on a
 * sign-out; the gift-list band is a separate island that each design pack's
 * `Document.astro` mounts after it. They share no Solid
 * root, and a claim navigates nowhere: the reveal is an in-page animation. So
 * nothing but this event can tell the band that the code form just signed in,
 * or that the guest just signed out. The band does not need to be a separate
 * island — its read is claim-gated like the rest of the invitation, so nested
 * in `InvitePage`'s claim-gated body it would appear at the same moment — and
 * moving it there would make this event unnecessary for it; the comment above
 * it in each `Document.astro` says the same.
 *
 * Without it the band stays absent after a claim, and stays up after a
 * sign-out, until the guest reloads.
 *
 * A bare `CustomEvent` with no payload, deliberately: the receiver re-reads the
 * server rather than trusting anything carried across, so this says only "ask
 * again", never "you are signed in".
 */
export const CLAIM_SESSION_EVENT = "cire:claim-session";

function announceClaimSession(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CLAIM_SESSION_EVENT));
}

/**
 * Record that this browser now holds a household session, so the next visit
 * restores instead of asking for the code. Call from the claim success path,
 * saying whether the claimed invite shows the household the plus-one prompt.
 *
 * The hint and the session it stands for are both minted by the same successful
 * claim and both last 30 days, so they lapse together — and the one place it
 * would be tempting to clear early (a 401) is ambiguous between "session is
 * dead" and "right guest, wrong wedding", where clearing would make a guest who
 * once opened someone else's invite link retype their code on their own invite.
 * The ONLY thing that clears it early is an explicit sign-out ({@link signOut}),
 * which is the unambiguous case that rationale excludes.
 */
export function noteClaimed(plusOnePromptShown = false): void {
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  const value = plusOnePromptShown ? PLUS_ONE_SHOWN : "1";
  document.cookie = `${CLAIMED_HINT}=${value}; Path=/; Max-Age=${CLAIMED_HINT_MAX_AGE}; SameSite=Lax${secure}`;
  announceClaimSession();
}

/**
 * End the household session: revoke it server-side and drop the local hint so
 * the next visit shows the code form instead of restoring.
 *
 * This is the one early clear {@link noteClaimed} allows. Its rationale is
 * about the AMBIGUOUS 401 — where clearing would
 * punish a guest who merely opened someone else's link — and an explicit,
 * user-initiated sign-out is the unambiguous case it excludes.
 *
 * Resolves `true` when the server confirmed the revoke, `false` otherwise. The
 * local hint is cleared either way and the caller must reset its UI either way:
 * a guest on a borrowed phone who taps "Sign out" and hits a flaky network must
 * not be left looking at the household's invite. The real cookie is HttpOnly
 * and host-scoped to the API origin, so only the server can clear it — which is
 * exactly why the boolean is worth surfacing rather than swallowing.
 */
export async function signOut(apiUrl: string): Promise<boolean> {
  clearClaimedHint();
  announceClaimSession();
  try {
    const res = await fetch(`${apiUrl}/api/claim/signout`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

function clearClaimedHint(): void {
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${CLAIMED_HINT}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

interface SessionRestoreOptions {
  apiUrl: string;
  /**
   * The wedding this page is rendering. REQUIRED for a restore to happen: the
   * guest site serves every wedding from one origin, while `cire_session` names
   * one family and therefore one wedding, so an unscoped restore could paint
   * another wedding's events into this one's shell. Absent ⇒ no restore.
   */
  slug?: string;
  /** Current claim result — non-null means the invite is already open. */
  result: Accessor<ClaimResult | null>;
  /** Called with the restored payload. Not called if the restore finds nothing. */
  onRestored: (result: ClaimResult) => void;
}

/**
 * Headless "am I already claimed?" primitive — the `GET /api/claim/session`
 * read, factored out like `createClaimCode` so every design pack reuses the
 * identical behaviour.
 *
 * A `cire_session` lasts 30 days, but before this the guest site had no way to
 * ask about one: `POST /api/claim` was the only door in, so a household that
 * had already opened its invite had to retype its code on every visit, and the
 * events list arrived only after they did. This turns the second visit into a
 * single GET that resolves while the hero is still painting.
 *
 * It cannot widen the claim gate: the server keys the read on the family id it
 * derived from the cookie, so this asks "what is MY invite", never "whose
 * invite is this". A guest with no session gets a 401 and the code form, which
 * is exactly today's behaviour.
 *
 * NOTE this can only ever be a client-side fetch, not an SSR one: `cire_session`
 * is host-scoped to `api.cireweddings.com` (deliberately — see the audit note in
 * `cire/api/src/lib/cookie.ts`), so the guest-site Worker never receives it and
 * cannot forward it while rendering.
 */
export function createSessionRestore(options: SessionRestoreOptions): void {
  onSettled(() => {
    if (typeof window !== "undefined" && new URL(window.location.href).searchParams.has("code")) {
      return;
    }
    if (options.result()) return;
    if (!hasClaimedHint()) return;
    const slug = options.slug;
    if (!slug) return;

    void (async () => {
      const data = await readSession(options.apiUrl, slug);
      if (data === null || options.result()) return;
      options.onRestored(data);
    })();
  });
}

async function readSession(
  apiUrl: string,
  slug: string,
  signal?: AbortSignal,
): Promise<ClaimResult | null> {
  try {
    const url = `${apiUrl}/api/claim/session?slug=${encodeURIComponent(slug)}`;
    const res = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      signal,
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return isValidClaimResponse(data) ? data : null;
  } catch {
    return null;
  }
}

/** The questions an event asks, unproven: as the page last read them again
 *  ({@link createInviteSync}), or as the claim brought them. The form proves
 *  them, so a visit that opens no form does not download what reads them. */
export function questionsOf(
  result: ClaimResult,
  event: EventSummary,
): Pick<EventSummary, "questions"> {
  return result.questionsRead ? { questions: result.questionsRead.get(event.id) } : event;
}

const sameName = (a: FamilyMember, b: FamilyMember): boolean =>
  a.firstName === b.firstName && a.lastName === b.lastName;

function answererOf(answer: unknown): string | null | undefined {
  if (typeof answer !== "object" || answer === null || !("guestId" in answer)) return undefined;
  const { guestId } = answer;
  return typeof guestId === "string" || guestId === null ? guestId : undefined;
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function repliesFor(
  current: ClaimResult,
  from: StoredReplies & { members: readonly FamilyMember[] },
): StoredReplies {
  const takes = new Map<string, boolean>();
  for (const member of current.members) {
    const there = from.members.find((m) => m.guestId === member.guestId);
    const other = isPlusOne(member) && (there === undefined || !sameName(there, member));
    takes.set(member.guestId, !other);
  }
  const taken = (guestId: string) => takes.get(guestId) === true;
  const kept = (guestId: string) => takes.get(guestId) === false;
  const takenAnswer = (answer: unknown) => {
    const guestId = answererOf(answer);
    return guestId === null || (guestId !== undefined && taken(guestId));
  };
  const keptAnswer = (answer: unknown) => kept(answererOf(answer) ?? "");
  return {
    rsvps: [
      ...from.rsvps.filter((r) => taken(r.guestId)),
      ...current.rsvps.filter((r) => kept(r.guestId)),
    ],
    answers: [
      ...listOf(from.answers).filter(takenAnswer),
      ...listOf(current.answers).filter(keptAnswer),
    ],
  };
}

interface InviteSyncOptions {
  apiUrl: string;
  /** The wedding this page is rendering, as for the restore. */
  slug?: string;
  result: Accessor<ClaimResult | null>;
  onRead: (result: ClaimResult) => void;
}

/** How a page's forms keep its copy of the household's replies in step with
 *  what is stored. The same four functions `RsvpPanel` takes. */
export interface InviteSync {
  reread: (behind?: readonly string[]) => Promise<StoredReplies | null>;
  takeSaved: (rsvps: RsvpSummary[], answers: unknown, members: readonly FamilyMember[]) => void;
  takeTurn: <T>(work: () => Promise<T>) => Promise<T>;
  isShowing: (members: readonly FamilyMember[]) => boolean;
}

/**
 * Keeps the page's copy of the household's replies and answers in step with what
 * is stored, across every form the page opens.
 *
 * `reread` reads the invite again through the session the household already
 * holds, so it spends no claim. It takes the couple's questions, the answers and
 * the replies. Nothing else moves: not who is answering, who is invited, nor an
 * event, so an open form keeps what it is being filled in with, and no card and
 * no sheet is drawn again for it. Resolves with the replies and answers the page
 * now holds, or null when nothing was taken: the read failed or took over 8
 * seconds, the session is another household's, or the page changed after it was
 * asked for, since a save, a plus-one or a sign-out is newer than what it read.
 * A newer call stops an older one. `behind` names answers the page cannot place;
 * ones a read has already been made for are not read for again, as one of a kind
 * this build does not know stays unplaced.
 *
 * Both take a plus-one's data only under the name this page shows. One with
 * another name there, or who is not there, keeps the page's own: what is stored
 * was given for somebody else.
 *
 * `takeSaved` takes what a save answered with, unless the page has signed out or
 * changed household since. `members` is whom the page showed when Save was
 * pressed: a plus-one named or renamed since is not whom the save was for, and
 * the invite is read again.
 *
 * `takeTurn` runs saves one at a time, in the order they were pressed.
 *
 * `isShowing` says whether the page still shows the household `members` are of,
 * by any one of them: false once it has signed out or changed household.
 */
export function createInviteSync(options: InviteSyncOptions): InviteSync {
  let reading: AbortController | null = null;
  const readFor = new Set<string>();

  async function reread(behind?: readonly string[]): Promise<StoredReplies | null> {
    if (behind?.every((answer) => readFor.has(answer))) return null;
    flush();
    const asked = options.result();
    if (!asked || !options.slug) return null;
    reading?.abort();
    const mine = new AbortController();
    reading = mine;
    const limit = setTimeout(() => mine.abort(), REREAD_LIMIT_MS);
    const fresh = await readSession(options.apiUrl, options.slug, mine.signal);
    clearTimeout(limit);
    if (fresh === null || mine.signal.aborted) return null;
    if (fresh.publicId !== asked.publicId || options.result() !== asked) return null;
    for (const answer of behind ?? []) readFor.add(answer);
    const replies = repliesFor(asked, fresh);
    const questionsRead = new Map(fresh.events.map((event) => [event.id, event.questions]));
    options.onRead({ ...asked, ...replies, questionsRead });
    return replies;
  }

  function isShowing(members: readonly FamilyMember[]): boolean {
    const current = options.result();
    return members.some((m) => current?.members.some((c) => c.guestId === m.guestId));
  }

  function takeSaved(
    rsvps: RsvpSummary[],
    answers: unknown,
    members: readonly FamilyMember[],
  ): void {
    const current = options.result();
    if (!current || !isShowing(members)) return;
    options.onRead({ ...current, ...repliesFor(current, { members, rsvps, answers }) });
    if (current.members !== members) void reread();
  }

  let last: Promise<unknown> | null = null;
  async function takeTurn<T>(work: () => Promise<T>): Promise<T> {
    const earlier = last;
    const turn = earlier === null ? work() : earlier.then(work, work);
    last = turn;
    try {
      return await turn;
    } finally {
      if (last === turn) last = null;
    }
  }

  return { reread, takeSaved, takeTurn, isShowing };
}
