import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import Button, { proseLinkClass } from "@cire/ui/button";
import PersonAvatar from "@cire/ui/person-avatar";
import {
  clearAuthError,
  createAuthFetch,
  isAuthExpired,
  readAuthError,
  startSignIn,
} from "@shared/rp-auth";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, createUniqueId, Match, onSettled, Show, Switch } from "solid-js";

import { moveFocus, pressedByPointer } from "./quiet-focus";
import type { AccountLinkState, FamilyMember, MailDelivery, SignedInAccount } from "./types";
import { readMail } from "./utils";

type NamedGuest = Pick<FamilyMember, "guestId" | "firstName" | "lastName" | "nickname">;

type Question =
  | { kind: "suggest"; guest: NamedGuest; name: string; picked: NamedGuest; pickedName: string }
  | { kind: "confirm"; picked: NamedGuest; pickedName: string };

/**
 * Guest-facing "Link your musubi account" box, shown in the claim and welcome
 * panel (`LoginSection`) once the household has said who is at the keyboard
 * ("Who are you?"). Purely ADDITIVE: the core invite never depends on this —
 * every failure path degrades to a quiet control rather than breaking the
 * claimed invite.
 *
 * It makes no request to draw itself. The claim or restore response (or the
 * member choice) already says whether the member is linked, whether this
 * browser is signed in to musubi, and — when it is safe to show — which
 * account that is (`state.account`).
 *
 * What it shows, for the chosen member:
 *
 * | Member linked? | Signed in? | Account matches? | Shows |
 * |---|---|---|---|
 * | no | no | — | "Sign in with musubi" |
 * | no | yes | — | picture, name and `@handle`, where the wedding's emails go once linked, and one of the three questions below |
 * | yes | yes | yes | picture, name and `@handle`, with "Unlink" |
 * | yes | yes | no | "{name} is linked to a different musubi account" — no account shown |
 * | yes | no | — | "{name} · linked to musubi", and "Sign in to manage" |
 *
 * A linked member's box also says that wedding emails go to the linked
 * account, when the API says they do (`delivery`).
 *
 * The questions, each on the press before it:
 *
 * 1. "Link {name} to @handle?" — Link.
 * 2. cire-api answers 422 `other_guest_matches` when the account's name is
 *    another guest's: "Are you {other}?". Yes makes that guest the household's
 *    chosen member (`onChoose`, the "Who are you?" step) and links them; no
 *    links the guest already chosen, and says so with `confirmedGuestId`.
 * 3. It answers 422 `confirmation_required` when the name is nobody's: "Are you
 *    {name}?". Yes links with `confirmedGuestId`; no goes back to "Who are
 *    you?".
 *
 * A question keeps the names it was asked with: yes to the second changes the
 * chosen member while the link is still on its way.
 *
 * The API links the session's member, who is another guest when another tab
 * chose one since: the box then shows the guest it linked.
 *
 * The account and the email notice stay in view through all three, and every
 * button that links is described by the notice. One press runs at a time: the
 * pressed button says so and keeps focus, and the others are `aria-disabled`.
 * Focus moves to the question when it changes, and to the heading when the
 * buttons go away (linked, unlinked, sign-in expired), where one status region,
 * mounted for the box's whole life, says what happened.
 *
 * Every sign-in sends `prompt=select_account`, so musubi shows which account is
 * signed in, with "Use another account", or asks for a sign-in when none is,
 * and never re-grants silently as whoever last used this browser. "Not you?"
 * is the household panel's one control (`onNotYou`): it clears the member and
 * ends this browser's cire musubi sign-in.
 *
 * A sign-in that did not happen comes back with `auth_error` in the address.
 * The box takes it out as it first draws, and tells a signed-out guest why,
 * linked or not, in one of the invitation's own sentences, never in the
 * address's text.
 *
 * The picture loads only from musubi's own host: cire-api drops any other
 * avatar URL (the guest site's CSP is report-only and lists no avatar host).
 * When there is none, or it fails to load, the box shows the account's
 * initial.
 *
 * The Link button sends the version of {@link ACCOUNT_EMAIL_NOTICE}, the
 * sentence shown above it, so cire-api mails the account's address only for
 * a link made with those words on screen.
 */
interface PulseAccountLinkProps {
  /** cire-api origin (same value the rest of the invite islands fetch from). */
  apiUrl: string;
  /** The household member this session chose. */
  member: FamilyMember;
  /** The household's link state, as the page holds it. */
  state: AccountLinkState;
  /** Where the member's wedding emails go, as the page holds it. */
  delivery: MailDelivery | null;
  /** This guest is now linked, with the email notice shown. */
  onLinked: (guestId: string) => void;
  /** The member's link is gone, and this is where their emails go now. */
  onUnlinked: (guestId: string, delivery: MailDelivery | null) => void;
  /**
   * Make this guest the household's chosen member and read their link state
   * again, as "Who are you?" does. Answers whether that guest is linked.
   */
  onChoose: (guestId: string) => Promise<"linked" | "unlinked" | "failed">;
  /** "Not you?" — clear the member and end the musubi sign-in. `quiet` when a pointer pressed it. */
  onNotYou: (quiet: boolean) => void;
  /**
   * Placement on the panel that hosts it — width, centring, spacing and the
   * corner, which depends on whether that panel is itself a card. The
   * component owns only its own surface.
   */
  class?: string;
}

function AccountPicture(props: { account: SignedInAccount }) {
  return (
    <PersonAvatar
      fallback="initial"
      name={props.account.displayName ?? props.account.handle ?? ""}
      url={props.account.avatarUrl}
      class="size-10"
    />
  );
}

function AccountCard(props: { account: SignedInAccount }) {
  return (
    <div class="flex max-w-full min-w-0 items-center gap-3">
      <AccountPicture account={props.account} />
      <span class="flex min-w-0 flex-col">
        <Show when={props.account.displayName}>
          {(name) => <span class="text-text text-ui-base truncate font-light">{name()}</span>}
        </Show>
        <Show when={props.account.handle}>
          {(handle) => (
            <span class="text-text-muted text-ui-sm truncate font-light">@{handle()}</span>
          )}
        </Show>
      </span>
    </div>
  );
}

const fullName = (guest: NamedGuest) =>
  [guest.firstName, guest.lastName].filter((part) => part.trim() !== "").join(" ");

function tellApart(guest: NamedGuest, other: NamedGuest): string {
  if (guest.firstName !== other.firstName) return guest.firstName;
  const full = fullName(guest);
  return full === fullName(other) && guest.nickname ? `${full} (${guest.nickname})` : full;
}

const LINK_FAILED = "Couldn’t link your account. Please try again.";
const UNLINK_FAILED = "Couldn’t unlink. Please try again.";
const SIGN_IN_FAILED = "Sign-in did not go through. Please try again.";
const SIGN_IN_ERRORS = new Map([
  ["sign_in_declined", "Sign-in was cancelled."],
  ["sign_in_failed", SIGN_IN_FAILED],
  ["sign_in_unavailable", "Signing in isn’t available right now. Please try again later."],
]);
const NAMED_ANSWER = "max-w-full wrap-anywhere whitespace-normal";

export function PulseAccountLink(props: PulseAccountLinkProps) {
  const authFetch = createAuthFetch({ apiBase: props.apiUrl });
  const noticeId = createUniqueId();

  const [question, setQuestion] = createSignal<Question | null>(null);
  const [busy, setBusy] = createSignal<"link" | "other" | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal("");
  const [expired, setExpired] = createSignal(false);
  let heading: HTMLHeadingElement | undefined;
  let asked: HTMLParagraphElement | undefined;

  const linked = () => props.state.linkedGuestIds.includes(props.member.guestId);
  const signedIn = () => props.state.signedIn && !expired();
  const account = () => (signedIn() ? props.state.account : undefined);
  const handleLabel = () => {
    const handle = account()?.handle;
    return handle ? `@${handle}` : "this account";
  };
  const suggestion = () => {
    const q = question();
    return q?.kind === "suggest" ? q : undefined;
  };
  const confirmation = () => {
    const q = question();
    return q?.kind === "confirm" ? q : undefined;
  };
  const asks = () => {
    const q = question();
    if (q === null) return `Link ${props.member.firstName} to ${handleLabel()}?`;
    return q.kind === "suggest"
      ? `This account’s name matches ${q.name} on your invitation, not ${q.pickedName}. Are you ${q.name}?`
      : `This account’s name doesn’t match ${q.pickedName}’s on the invitation. Are you ${q.pickedName}?`;
  };

  onSettled(() => {
    const reason = readAuthError();
    if (reason === null) return;
    clearAuthError();
    if (!signedIn()) setError(SIGN_IN_ERRORS.get(reason) ?? SIGN_IN_FAILED);
  });

  function signIn() {
    setError(null);
    startSignIn({ apiBase: props.apiUrl }, window.location.href, { prompt: "select_account" });
  }

  async function press(
    which: "link" | "other",
    e: MouseEvent,
    work: () => Promise<"heading" | "question" | "stay">,
  ) {
    if (busy() !== null) return;
    const quiet = pressedByPointer(e);
    setError(null);
    setStatus("");
    setBusy(which);
    const next = await work();
    setBusy(null);
    if (next === "stay") return;
    queueMicrotask(() => moveFocus(next === "heading" ? heading : asked, quiet));
  }

  function ask(next: Question | null) {
    setQuestion(next);
    return "question" as const;
  }

  async function link(guest: NamedGuest, confirmed: boolean) {
    const accountLabel = handleLabel();
    const failed = (message: string) => {
      setError(message);
      return "stay" as const;
    };
    try {
      const res = await authFetch(`${props.apiUrl}/api/account/link`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version,
          confirmedGuestId: confirmed ? guest.guestId : undefined,
        }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.status === 201) {
        const seat = linkedSeat(body) ?? guest.guestId;
        if (seat === guest.guestId) props.onLinked(seat);
        else if ((await props.onChoose(seat)) === "failed") return failed(LINK_FAILED);
        setQuestion(null);
        setStatus(
          seat === guest.guestId
            ? `${guest.firstName} is linked to ${accountLabel}.`
            : "This account is linked to your invitation.",
        );
        return "heading";
      }
      const code = refusalCode(body);
      if (res.status === 409 && code === "member_required") {
        props.onNotYou(false);
        return "stay";
      }
      if (res.status === 409) {
        const now = await props.onChoose(guest.guestId);
        if (now === "failed") return failed(LINK_FAILED);
        if (now === "unlinked") {
          return failed(
            "This musubi account is already linked to someone else on your invitation.",
          );
        }
        setQuestion(null);
        setStatus(`${guest.firstName} is already linked to musubi.`);
        return "heading";
      }
      if (res.status === 422) {
        const other = code === "other_guest_matches" ? suggestedGuest(body) : null;
        if (other) {
          return ask({
            kind: "suggest",
            guest: other,
            name: tellApart(other, guest),
            picked: guest,
            pickedName: tellApart(guest, other),
          });
        }
        if (code === "other_guest_matches" || code === "confirmation_required") {
          return ask({ kind: "confirm", picked: guest, pickedName: guest.firstName });
        }
      }
      if (res.status === 503) return failed("Account linking isn’t available right now.");
      if (res.status === 400 && code === "email_notice_outdated") {
        return failed("This page is out of date. Please reload it and try again.");
      }
      return failed(LINK_FAILED);
    } catch (err) {
      if (!isAuthExpired(err)) return failed(LINK_FAILED);
      setExpired(true);
      setQuestion(null);
      setError("Your sign-in expired. Please sign in again.");
      return "heading";
    }
  }

  async function switchAndLink(guest: NamedGuest, name: string) {
    const now = await props.onChoose(guest.guestId);
    if (now === "failed") {
      setError(`Couldn’t switch to ${name}. Please try again.`);
      return "stay";
    }
    if (now === "linked") {
      setQuestion(null);
      setStatus(`${guest.firstName} is already linked to musubi.`);
      return "heading";
    }
    const next = await link(guest, false);
    return next === "stay" ? ask(null) : next;
  }

  async function unlink() {
    const { guestId, firstName } = props.member;
    const failed = (message: string) => {
      setError(message);
      return "stay" as const;
    };
    try {
      const res = await fetch(`${props.apiUrl}/api/account/link/${encodeURIComponent(guestId)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (res.ok || res.status === 404) {
        const { delivery } = readMail(await res.json().catch(() => null));
        setStatus(`${firstName} is no longer linked to musubi.`);
        props.onUnlinked(guestId, delivery);
        return "heading";
      }
      return failed(
        res.status === 403
          ? "Only the musubi account this seat is linked to can unlink it."
          : UNLINK_FAILED,
      );
    } catch {
      return failed(UNLINK_FAILED);
    }
  }

  const inert = () => (busy() === null ? undefined : "true");

  const notYouButton = () => (
    <Button
      variant="subtle"
      size="sm"
      type="button"
      aria-disabled={inert()}
      onClick={(e) => props.onNotYou(pressedByPointer(e))}
    >
      Not you?
    </Button>
  );

  const linkButton = (label: () => string, onPress: () => ReturnType<typeof link>) => (
    <Button
      variant="cta"
      type="button"
      aria-disabled={inert()}
      aria-describedby={noticeId}
      class={NAMED_ANSWER}
      onClick={(e) => void press("link", e, onPress)}
    >
      {busy() === "link" ? "Linking…" : label()}
    </Button>
  );

  return (
    <section
      class={`border-gold/30 border px-5 py-6 text-left ${props.class ?? ""}`}
      aria-labelledby="pulse-link-heading"
    >
      <h3
        id="pulse-link-heading"
        ref={(el) => (heading = el)}
        tabindex={-1}
        class="font-display text-gold-ink text-ui-lg leading-ui-tight mb-1 font-light italic"
      >
        Link your musubi account
      </h3>
      <p class="text-text-muted text-ui-sm leading-ui-normal mb-4 font-light">
        Connect your musubi account so this invitation appears in Pulse. Optional — your invite
        works either way.
      </p>
      <output class="sr-only">{status()}</output>

      <Switch>
        <Match when={linked() && account()}>
          {(acct) => (
            <div class="flex flex-wrap items-center justify-between gap-3">
              <AccountCard account={acct()} />
              <span class="flex items-center gap-2">
                <span class="text-gold-ink font-body text-ui-xs tracking-ui-wider uppercase">
                  ✓ Linked
                </span>
                <Button
                  variant="subtle"
                  size="sm"
                  type="button"
                  aria-disabled={inert()}
                  onClick={(e) => void press("other", e, unlink)}
                >
                  {busy() === "other" ? "Unlinking…" : "Unlink"}
                </Button>
                {notYouButton()}
              </span>
            </div>
          )}
        </Match>
        <Match when={linked() && signedIn()}>
          <p class="text-text text-ui-sm mb-3 font-light">
            {props.member.firstName} is linked to a different musubi account.
          </p>
          {notYouButton()}
        </Match>
        <Match when={linked()}>
          <div class="flex flex-wrap items-center gap-3">
            <p class="text-text text-ui-sm font-light">
              {props.member.firstName} · linked to musubi
            </p>
            <Button variant="subtle" size="sm" type="button" onClick={signIn}>
              Sign in to manage
            </Button>
            {notYouButton()}
          </div>
        </Match>
        <Match when={account()}>
          {(acct) => (
            <div class="flex flex-col gap-3">
              <AccountCard account={acct()} />
              <p
                ref={(el) => (asked = el)}
                tabindex={-1}
                class="text-text text-ui-sm leading-ui-normal font-light"
              >
                {asks()}
              </p>
              <p class="text-text-muted text-ui-sm leading-ui-normal font-light">
                <span id={noticeId}>{ACCOUNT_EMAIL_NOTICE.text}</span> See our{" "}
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
              </p>
              <span class="flex flex-wrap items-center gap-2">
                <Switch>
                  <Match when={question() === null}>
                    {linkButton(
                      () => "Link",
                      () => link(props.member, false),
                    )}
                    {notYouButton()}
                  </Match>
                  <Match when={suggestion()}>
                    {(q) => (
                      <>
                        {linkButton(
                          () => `Yes, I’m ${q().name}`,
                          () => switchAndLink(q().guest, q().name),
                        )}
                        <Button
                          variant="touchLink"
                          type="button"
                          class={NAMED_ANSWER}
                          aria-disabled={inert()}
                          aria-describedby={noticeId}
                          onClick={(e) => void press("other", e, () => link(q().picked, true))}
                        >
                          {busy() === "other" ? "Linking…" : `No, I’m ${q().pickedName}`}
                        </Button>
                      </>
                    )}
                  </Match>
                  <Match when={confirmation()}>
                    {(q) => (
                      <>
                        {linkButton(
                          () => `Yes, I’m ${q().pickedName}`,
                          () => link(q().picked, true),
                        )}
                        <Button
                          variant="touchLink"
                          type="button"
                          class={NAMED_ANSWER}
                          aria-disabled={inert()}
                          onClick={(e) => props.onNotYou(pressedByPointer(e))}
                        >
                          No, I’m not {q().pickedName}
                        </Button>
                      </>
                    )}
                  </Match>
                </Switch>
              </span>
            </div>
          )}
        </Match>
        <Match when={true}>
          <Button variant="cta" type="button" onClick={signIn} class="self-start">
            Sign in with musubi
          </Button>
        </Match>
      </Switch>

      <Show when={linked() && props.delivery === "account"}>
        <p class="text-text-muted text-ui-sm leading-ui-normal mt-3 font-light">
          Any wedding emails go to the linked account’s email address.
        </p>
      </Show>
      <Show when={error()}>
        <Notice size="inline" tone="danger" alert class="mt-3">
          {error()}
        </Notice>
      </Show>
    </section>
  );
}

function refusalCode(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("error" in body)) return undefined;
  return typeof body.error === "string" ? body.error : undefined;
}

function linkedSeat(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("guestId" in body)) return undefined;
  return typeof body.guestId === "string" ? body.guestId : undefined;
}

function suggestedGuest(body: unknown): NamedGuest | null {
  if (typeof body !== "object" || body === null || !("guest" in body)) return null;
  const guest = body.guest;
  if (typeof guest !== "object" || guest === null) return null;
  if (!("guestId" in guest) || typeof guest.guestId !== "string") return null;
  if (!("firstName" in guest) || typeof guest.firstName !== "string") return null;
  return {
    guestId: guest.guestId,
    firstName: guest.firstName,
    lastName: "lastName" in guest && typeof guest.lastName === "string" ? guest.lastName : "",
    nickname: "nickname" in guest && typeof guest.nickname === "string" ? guest.nickname : null,
  };
}
