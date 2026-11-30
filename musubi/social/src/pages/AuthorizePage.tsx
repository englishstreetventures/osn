import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { HANDLE_HINT } from "@osn/auth-ui/handle-copy";
import { writeStoredWait } from "@osn/auth-ui/pending-recovery";
import { hasPendingSignUp } from "@osn/auth-ui/pending-sign-up";
import type { AuthorizeContext, PublicProfile } from "@osn/client";
import { AuthorizeError, describeAuthError } from "@osn/client";
import { clsx } from "@shared/ui/lib/utils";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Chip } from "@shared/ui/ui/chip";
import { Notice, type NoticeTone } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { A, useSearchParams } from "@solidjs/router";
import {
  createMemo,
  createResource,
  createSignal,
  For,
  type JSX,
  lazy,
  Match,
  onCleanup,
  Show,
  Suspense,
  Switch,
} from "solid-js";

import { BackError, BackLabel } from "../components/DeletionWindowBack";
import { WindowLoading } from "../components/DeletionWindowFrame";
import { ProfileChoice, ProfileIdentity, ProfileRow } from "../components/ProfileChoice";
import { ResponsiveSkeleton } from "../components/ResponsiveSkeleton";
import { PRODUCT_NAME } from "../lib/auth";
import { authorizeClient } from "../lib/authorize";
import { usePageTitle } from "../lib/page-title";
import { safeAvatarUrl } from "../lib/utils";

/**
 * The OIDC consent screen.
 *
 * The page is handed one opaque request id and nothing else — every OAuth
 * parameter (client, scopes, redirect URI, state) stays parked server-side, so
 * a tampered address bar cannot widen what the user approves. Everything
 * rendered here comes from `GET /authorize/context`.
 *
 * Rules this page must not break (see [[authorize-ui]]):
 *   - never render an OAuth parameter out of its own URL;
 *   - `redirectTo` is opaque — assign it verbatim, never parse or rewrite it;
 *   - a denial is a decision — every Cancel, and the deletion screen's Back
 *     to <app>, declines through `/authorize/decline` rather than abandoning
 *     the request for the rest of its 10-minute life;
 *   - nothing from the context is persisted locally.
 */

const REQUEST_PATTERN = /^oar_[a-f0-9]{12}$/;

/**
 * Sign-in drags in the Effect runtime, the WebAuthn client and five auth
 * clients. The common case — an already-signed-in user — never reaches it, so
 * it loads only on the branch that needs it.
 */
const AuthorizeSignIn = lazy(() =>
  import("../components/AuthorizeSignIn").then((m) => ({ default: m.AuthorizeSignIn })),
);

/**
 * The deletion screen, for an account whose deletion is pending. It carries
 * its own `AuthProvider` and the step-up ceremony, so it too loads only on the
 * branch that needs it.
 */
const AuthorizeDeletionWindow = lazy(() =>
  import("../components/AuthorizeDeletionWindow").then((m) => ({
    default: m.AuthorizeDeletionWindow,
  })),
);

type ScopeCopy = { label: string; detail?: string };

/**
 * The only user-facing strings with security weight. One map, so a reviewer
 * can read every claim the user is agreeing to hand over in one place.
 */
const SCOPE_COPY = {
  openid: { label: "Confirm who you are" },
  profile: { label: "See your profile", detail: "Name, handle and picture." },
  email: {
    label: "See your email address",
    detail:
      "Your email belongs to your account, not this profile — every app you allow sees the same one.",
  },
} satisfies Record<string, ScopeCopy>;

/** A scope the map has copy for — anything else is shown as its raw name. */
const isKnownScope = (scope: string): scope is keyof typeof SCOPE_COPY =>
  Object.hasOwn(SCOPE_COPY, scope);

const scopeCopy = (scope: string): ScopeCopy | undefined =>
  isKnownScope(scope) ? SCOPE_COPY[scope] : undefined;

const scopeLabel = (scope: string) => scopeCopy(scope)?.label ?? scope;
const scopeDetail = (scope: string) => scopeCopy(scope)?.detail ?? null;

/** The one place the page leaves for the relying party. */
function navigateTo(url: string) {
  window.location.assign(url);
}

type Screen =
  | "loading"
  | "signedOut"
  | "account"
  | "picker"
  | "consent"
  | "deletion"
  | "redirecting"
  | "dead"
  | "error";

/**
 * `<Switch>` swaps the whole screen without moving focus, so a screen
 * reader is told nothing when the page flips to "Taking you back…" or to a
 * terminal state — the user is left on a page that silently changed under
 * them. One polite live region announces each transition.
 *
 * Short labels, not the screen's own copy: the region names what happened so
 * the user knows to go read, rather than reciting a card they are about to
 * hear anyway. "error" stays out of it — that screen already carries a
 * `role="alert"`, and announcing both talks over the message twice.
 */
const SCREEN_ANNOUNCEMENT = {
  loading: "Checking this request.",
  signedOut: "Sign in to continue.",
  account: "Check the account to use.",
  picker: "Choose a profile.",
  consent: "Review what this app is asking for.",
  deletion: "Your account is set to be deleted.",
  redirecting: "Taking you back to the app.",
  dead: "This sign-in request cannot continue.",
  error: null,
} satisfies Record<Screen, string | null>;

/**
 * Each screen's name in the browser tab, the history entry and a bookmark,
 * then " · Musubi" (`usePageTitle`). None names the app: those are the app's
 * own words, and the screen's `h1` already carries them. The sign-in screen
 * names the half of its panel on screen (`SIGN_UP_TITLE`).
 */
const SCREEN_TITLE = {
  loading: "Checking this request",
  signedOut: "Sign in",
  account: "Choose an account",
  picker: "Choose a profile",
  consent: "Review access",
  deletion: "Your account is set to be deleted",
  redirecting: "Taking you back",
  dead: "Request ended",
  error: "Could not load this request",
} satisfies Record<Screen, string>;

/** The sign-in screen's title while its panel shows sign-up. */
const SIGN_UP_TITLE = "Create your account";

/**
 * The one sentence for a request that has been used or has expired, or that
 * this browser never held: the server answers all three alike, on purpose.
 * Every ending that comes from such a request leads with it.
 */
const USED_OR_EXPIRED = "This request has already been used or has expired.";

/**
 * How the page ended: its heading, and what to say before "Go back to <app>
 * and start again.", if anything.
 */
type Ending = { heading: string; lead?: string };

const ENDINGS = {
  invalidLink: { heading: "This sign-in link is not valid." },
  invalidClient: { heading: "This app is no longer able to sign you in." },
  tooManySignIns: {
    heading: "This app keeps asking for a newer sign-in than we can provide.",
  },
  stillPending: { heading: "Your account is back, but this sign-in can't carry on." },
} satisfies Record<string, Ending>;

/**
 * What the screen's one notice slot says: guidance in the secondary ink
 * (`info`), or a failure in the danger ink.
 */
type PageNotice = { tone: Extract<NoticeTone, "info" | "danger">; text: string };

/** The sign-in screen's guidance on the way to another account. */
const ANOTHER_ACCOUNT: PageNotice = {
  tone: "info",
  text: "Sign in with the account you want to use.",
};

const sameProfileSet = (before: ReadonlySet<string>, after: readonly PublicProfile[]) =>
  after.length === before.size && after.every((p) => before.has(p.id));

export function AuthorizePage() {
  const [params] = useSearchParams();
  const requestId = createMemo(() => {
    const raw = params.request;
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === "string" && REQUEST_PATTERN.test(value) ? value : null;
  });
  // Advisory only — the server re-derives every requirement at decision time.
  const reason = createMemo(() => {
    const raw = params.reason;
    return Array.isArray(raw) ? raw[0] : raw;
  });

  // The context READ hangs off this controller, aborted when the page goes
  // away — a read left in flight past unmount holds a connection open and
  // resolves into a component that no longer exists.
  //
  // The decision POST deliberately does NOT. Aborting a fetch does not
  // un-send it, and that call is what records consent and mints the code — so
  // cancelling it client-side cannot undo the grant, it only hides that the
  // grant may have happened. Reads are safe to abandon; writes are not.
  const inflightRead = new AbortController();
  onCleanup(() => inflightRead.abort());

  const [context, { refetch }] = createResource(requestId, (id) =>
    authorizeClient.getContext(id, { signal: inflightRead.signal }),
  );

  const [chosenId, setChosenId] = createSignal<string | null>(null);
  const [pickerOpen, setPickerOpen] = createSignal(false);
  // The call a screen's button has out: Allow's decision, or Cancel's decline.
  // That button is busy; every other action on the screen is disabled.
  const [deciding, setDeciding] = createSignal<"allow" | "cancel" | null>(null);
  const submitting = () => deciding() !== null;
  const [redirecting, setRedirecting] = createSignal(false);
  // Set when Allow came back `login_required` / `unauthorized`: the parked
  // request is still alive, so we re-authenticate and post the SAME request id
  // again rather than restarting the flow.
  const [reauth, setReauth] = createSignal(false);
  // How many times the decision has bounced back `login_required` after a fresh
  // sign-in. A relying party with a tiny `max_age` can make every replay fail
  // the freshness check again; without a ceiling the user is trapped repeating
  // passkey ceremonies. After MAX_REAUTH_ATTEMPTS we stop and show a terminal
  // "go back to the app" screen instead of looping.
  const MAX_REAUTH_ATTEMPTS = 2;
  const [reauthCount, setReauthCount] = createSignal(0);
  // `reason=login` (and `reason=create`) mean the flow demands a session
  // created after the request was parked, so the ceremony leads even when a
  // session already exists. One sign-in on this page satisfies it — the flag
  // is what stops the sign-in screen looping, since the URL still says
  // `login` / `create` afterwards.
  const [signedInHere, setSignedInHere] = createSignal(false);
  // Which half of the sign-in panel leads; its loading placeholder takes the
  // same shape, so nothing jumps when the panel's code lands.
  // A sign-up this tab was waiting on before a reload leads too, so its
  // waiting view resumes and a link confirmed meanwhile finishes here.
  const panelMode = (): "register" | "signIn" =>
    (reason() === "create" || hasPendingSignUp()) && !signedInHere() ? "register" : "signIn";
  // `reason=select_account`: the app wants the person at the keyboard to say
  // which account this is, because the browser may be shared. The account
  // screen leads until they press Continue — or until they sign in on this
  // page, since a sign-in here is itself the choice of account.
  const [accountConfirmed, setAccountConfirmed] = createSignal(false);
  // "Use another account" was pressed: the sign-in panel shows over a live
  // session, with a way back to the account screen.
  const [switching, setSwitching] = createSignal(false);
  // An Allow held through a fresh sign-in, to be replayed once it lands. A
  // refusal is never held: Cancel declines, which asks for no session.
  const [approvalHeld, setApprovalHeld] = createSignal(false);
  // What the sign-in panel reports: the half on screen (null while its code
  // loads or once it is gone), and whether it holds a recovery session.
  const [panelShown, setPanelShown] = createSignal<"register" | "signIn" | null>(null);
  const [holdingRecovery, setHoldingRecovery] = createSignal(false);
  // The account was kept on the deletion screen here: if the request has
  // expired by the time the page reads it again, the ending says the account
  // is back all the same.
  const [keptHere, setKeptHere] = createSignal(false);
  const [fatal, setFatal] = createSignal<Ending | null>(null);
  const [notice, setNotice] = createSignal<PageNotice | null>(null);
  // The picker's choice before Continue fixes it. Arrow keys move a radio as
  // they choose it, so the picker must not leave on a change.
  const [pickerChoice, setPickerChoice] = createSignal<string | null>(null);

  const ctx = (): AuthorizeContext | undefined => (context.error ? undefined : context());
  const profiles = () => ctx()?.profiles ?? [];

  // An id that is one of the profiles on screen, else null: a choice made
  // before the account changed (a sign-in as someone else) is not one of
  // them, and never stands.
  const listed = (id: string | null | undefined) =>
    id && profiles().some((p) => p.id === id) ? id : null;
  // The first of the chosen, the linked and the first profile.
  const selectedId = createMemo(
    () => listed(chosenId()) ?? listed(ctx()?.linkedProfileId) ?? profiles()[0]?.id ?? null,
  );
  const selected = createMemo(() => profiles().find((p) => p.id === selectedId()) ?? null);

  /**
   * The picker leads when there is a real choice to make: several profiles and
   * either the app asked for one (`select_account`) or it has never seen any of
   * them. Single-profile accounts never see this screen. On `select_account`
   * the account screen comes first and its own profile list settles the
   * choice, so the picker only follows a sign-in made on this page.
   */
  const autoPicker = createMemo(() => {
    const c = ctx();
    if (!c || c.profiles.length < 2) return false;
    return reason() === "select_account" || c.linkedProfileId === null;
  });
  const showPicker = createMemo(() => pickerOpen() || (autoPicker() && chosenId() === null));

  /**
   * Terminal states name the app only if context was ever loaded. The last
   * name loaded stays, so a read that fails after one (the request expired
   * while the person kept their account) still names the app.
   */
  const clientName = createMemo<string | null>((last) => ctx()?.client.name ?? last, null);

  /**
   * A request that is used, expired or another browser's. After a keep on
   * the deletion screen the ending says the account is back all the same.
   */
  const usedOrExpired = (): Ending =>
    keptHere()
      ? { heading: USED_OR_EXPIRED, lead: "Your account is back." }
      : { heading: USED_OR_EXPIRED };

  /** The ending a terminal refusal of this request brings. */
  const endingFor = (err: AuthorizeError): Ending =>
    err.code === "invalid_client" ? ENDINGS.invalidClient : usedOrExpired();

  const ending = createMemo((): Ending | null => {
    if (fatal()) return fatal();
    if (requestId() === null) return ENDINGS.invalidLink;
    const err = context.error;
    if (err instanceof AuthorizeError && err.terminal) return endingFor(err);
    return null;
  });

  /**
   * A context failure the request survives — rate limiting, or the network.
   * Retryable, so it gets a message and a button rather than the spinner it
   * would otherwise sit behind for ever. The copy map's sentence, never the
   * error's own text.
   */
  const loadError = createMemo(() => {
    const err = context.error;
    if (!err || (err instanceof AuthorizeError && err.terminal)) return null;
    return describeAuthError(err);
  });

  // `<Switch>` asks each `Match` in turn, so this is the one tracked value the
  // whole page hangs off — computed once per change, not once per branch.
  const screen = createMemo((): Screen => {
    if (redirecting()) return "redirecting";
    if (ending()) return "dead";
    if (loadError()) return "error";
    if (context.loading || !ctx()) return "loading";
    const fresh = reason() === "login" || reason() === "create";
    if (!ctx()!.signedIn || reauth() || switching() || (fresh && !signedInHere())) {
      return "signedOut";
    }
    // Nothing of consent while the account's deletion is pending: no
    // profile, no Allow. The profiles the context lists are ignored.
    if (ctx()!.pendingDeletion) return "deletion";
    if (reason() === "select_account" && !accountConfirmed() && !signedInHere()) {
      return "account";
    }
    if (showPicker()) return "picker";
    return "consent";
  });

  // The sign-in screen's half: the panel's own report once it is in, else
  // the half it will open on.
  const shownHalf = () => panelShown() ?? panelMode();
  usePageTitle(() =>
    screen() === "signedOut" && shownHalf() === "register" ? SIGN_UP_TITLE : SCREEN_TITLE[screen()],
  );

  // Set by the error card's Try again. A failed load keeps `context.error`
  // until the next try settles, so the card stays up through a retry. Its
  // alert speaks the first failure as it appears; each later one is said
  // through the live region, because the alert's text does not change.
  const [retried, setRetried] = createSignal(false);

  const announcement = () => {
    const now = screen();
    if (now !== "error") return SCREEN_ANNOUNCEMENT[now];
    if (context.loading) return SCREEN_ANNOUNCEMENT.loading;
    return retried() ? loadError() : null;
  };

  // Try again is busy while the load runs: it keeps focus and refuses a press.
  function retryLoad() {
    if (context.loading) return;
    setRetried(true);
    void refetch();
  }

  /** A retryable failure — the request survives, the page does not restart. */
  function softFail(message: string) {
    setNotice({ tone: "danger", text: message });
    setDeciding(null);
  }

  /** Allow: the profile on screen, posted as the decision. */
  async function allow() {
    const id = requestId();
    const profileId = selectedId();
    if (!id || !profileId || submitting()) return;
    setDeciding("allow");
    setNotice(null);
    try {
      const { redirectTo } = await authorizeClient.submitDecision({
        requestId: id,
        profileId,
        approved: true,
      });
      setRedirecting(true);
      navigateTo(redirectTo);
    } catch (err) {
      if (err instanceof AuthorizeError) {
        if (err.terminal) {
          setFatal(endingFor(err));
          setDeciding(null);
          return;
        }
        if (err.code === "access_denied") {
          // The account's deletion is pending (asked for since this screen
          // loaded): the request is still alive, and reading it again shows
          // the deletion screen.
          setDeciding(null);
          void refetch();
          return;
        }
        if (err.needsSignIn) {
          // A fresh sign-in already didn't satisfy the freshness demand this
          // many times — stop looping and end the flow.
          if (reauthCount() >= MAX_REAUTH_ATTEMPTS) {
            setFatal(ENDINGS.tooManySignIns);
            setDeciding(null);
            return;
          }
          setReauthCount((n) => n + 1);
          // Hold the answer; replay it once the fresh session exists.
          setApprovalHeld(true);
          setReauth(true);
          setDeciding(null);
          setNotice({ tone: "info", text: "Please sign in again to continue." });
          return;
        }
      }
      softFail(describeAuthError(err));
    }
  }

  /**
   * Back to the app with a refusal: `/authorize/decline`, which needs the
   * request's binding cookie and nothing else, so no screen asks for a
   * session, or a fresher one, just to say no. A request already gone ends
   * the flow here; any other failure is thrown to the caller, which says so
   * where it was pressed. Leaving ends a recovery link's wait this tab holds,
   * as the recovery view's own Back does, so the next sign-in here does not
   * open on it. A recovery send still out when the decline answers writes its
   * wait late, after the panel has gone, so the wait is cleared again as the
   * page leaves.
   */
  async function decline(): Promise<void> {
    const id = requestId();
    if (!id) return;
    try {
      const { redirectTo } = await authorizeClient.decline(id);
      writeStoredWait(null);
      window.addEventListener("pagehide", () => writeStoredWait(null), { once: true });
      setRedirecting(true);
      navigateTo(redirectTo);
    } catch (err) {
      if (err instanceof AuthorizeError && err.terminal) {
        setFatal(endingFor(err));
        return;
      }
      throw err;
    }
  }

  /** Cancel, on every screen that decides: busy while the decline is out. */
  async function cancel() {
    if (submitting()) return;
    setDeciding("cancel");
    setNotice(null);
    try {
      await decline();
    } catch (err) {
      softFail(describeAuthError(err));
    }
  }

  /**
   * The held answer belongs to whoever read the client card and clicked it.
   * Replaying it after a sign-in is only safe while that is still the account
   * on screen — on a shared device the person who re-authenticates may not be
   * the person who answered. Context carries no account id, so the profile set
   * is the proxy: if it changed, the answer is dropped and the consent screen
   * is shown again with the new account's profiles.
   */
  async function afterSignIn() {
    setReauth(false);
    setSwitching(false);
    setSignedInHere(true);
    setNotice(null);
    const before = new Set(profiles().map((p) => p.id));
    const held = approvalHeld();
    setApprovalHeld(false);
    await refetch();
    if (!sameProfileSet(before, profiles())) {
      setChosenId(null);
      setPickerChoice(null);
      if (held) {
        setNotice({
          tone: "info",
          text: "You signed in as a different account — check this before continuing.",
        });
      }
      return;
    }
    if (held) await allow();
  }

  /**
   * The account is kept: the request is read again, and with the account live
   * the page goes on to consent for the same request. Expired by now, it ends
   * saying the account is back.
   */
  async function afterKeep() {
    setKeptHere(true);
    setNotice(null);
    try {
      await refetch();
    } catch {
      // A failed read shows its own ending; there is nothing more to decide.
      return;
    }
    // The screen hands back when the deletion's status says nothing is
    // pending; this page reads the account itself. Should the two still
    // disagree, it stops here rather than hand back and forth without end.
    if (ctx()?.pendingDeletion) {
      setFatal(ENDINGS.stillPending);
    }
  }

  /** The deletion screen's session has gone: read again, which offers sign-in. */
  function afterDeletionSignOut() {
    setNotice(null);
    setChosenId(null);
    setPickerChoice(null);
    void refetch();
  }

  /**
   * Continue on the account screen. The profile on screen becomes the choice,
   * and the page moves on to consent. Consent is shown even for a first-party
   * app: the page sees only `reason=select_account`, and the app may have
   * paired it with `prompt=consent`.
   */
  function confirmAccount() {
    setChosenId(selectedId());
    setNotice(null);
    setAccountConfirmed(true);
  }

  /**
   * The picker's radio: its own choice until Continue, else a profile already
   * settled, by the person (consent's Change) or by the app (the one it
   * knows). With neither, no radio is checked and Continue waits: an app
   * that knows none of the account's profiles learns one only when the
   * person picks it.
   */
  const pickerValue = () =>
    listed(pickerChoice()) ?? listed(chosenId()) ?? listed(ctx()?.linkedProfileId) ?? "";

  /** Continue on the picker: its choice becomes the profile, and consent follows. */
  function confirmPick() {
    const id = pickerValue();
    if (!id) return;
    setChosenId(id);
    setPickerChoice(null);
    setPickerOpen(false);
    setNotice(null);
  }

  /** Change on the consent screen: the picker again, starting from the profile in force. */
  function openPicker() {
    setPickerChoice(null);
    setPickerOpen(true);
  }

  return (
    // `shrink-0`: the scroll column around it is a flex column, and a screen
    // taller than the viewport would otherwise be squeezed to `min-h-dvh`,
    // crushing the buttons that sit directly in it (Cancel, Back) to their
    // text's height rather than scrolling.
    <main class="mx-auto flex min-h-dvh w-full max-w-md shrink-0 flex-col justify-center px-6 py-10">
      {/* The region itself is always mounted — a live region added to
          the DOM at the same moment as its text is not reliably announced.
          `<output>` carries an implicit `role="status"` (and with it
          `aria-live="polite"`), which is the semantic element for a value the
          page computes rather than one the user typed. */}
      <output class="sr-only" aria-live="polite">
        {announcement()}
      </output>
      <Switch>
        <Match when={screen() === "loading"}>
          <p class="text-muted-foreground text-body text-center">Checking this request…</p>
        </Match>

        <Match when={screen() === "dead"}>
          {/* The load-error card's shape: the ending and what to do, then
              one way on, to Musubi itself. No retry: the request cannot be
              revived, and the app it came from is not ours to link. */}
          <Card padding="lg" class="flex flex-col gap-6">
            <div class="flex flex-col gap-2">
              <h1 class="text-foreground text-title font-medium">{ending()?.heading}</h1>
              <p class="text-muted-foreground text-body">
                <Show when={ending()?.lead}>{(lead) => <>{lead()} </>}</Show>
                <Show
                  when={clientName()}
                  fallback="Go back to the app you came from and start again."
                >
                  {(name) => (
                    <>
                      Go back to{" "}
                      <span class="wrap-anywhere" translate="no">
                        {name()}
                      </span>{" "}
                      and start again.
                    </>
                  )}
                </Show>
              </p>
            </div>
            <A
              href="/"
              class={clsx(
                buttonVariants({ variant: "secondary", size: "lg" }),
                "w-full max-md:h-11",
              )}
            >
              Go to {PRODUCT_NAME}
            </A>
          </Card>
        </Match>

        <Match when={screen() === "error"}>
          <Card padding="lg" class="flex flex-col gap-6">
            <div class="flex flex-col gap-2">
              <h1 class="text-foreground text-title font-medium">Could not load this request</h1>
              <Notice tone="danger" size="inline" alert>
                {loadError()}
              </Notice>
            </div>
            <Button size="lg" class="w-full max-md:h-11" busy={context.loading} onClick={retryLoad}>
              {context.loading ? "Checking…" : "Try again"}
            </Button>
          </Card>
        </Match>

        <Match when={screen() === "redirecting"}>
          <p class="text-muted-foreground text-body text-center">Taking you back…</p>
        </Match>

        <Match when={screen() === "signedOut"}>
          <ClientCard context={ctx()} />
          {/* Unframed: the panel's own header leads it, 24px under the
              client card, with the screen's notice above it. On the way to
              another account the notice says what to do, unless a failure
              holds the slot. */}
          <div class="mt-6 flex flex-col gap-4">
            <NoticeSlot notice={notice() ?? (switching() ? ANOTHER_ACCOUNT : null)} />
            {/* Out of reach while Cancel's decline is out, so nothing in the
                panel starts while the page leaves. */}
            <div inert={deciding() === "cancel" || undefined}>
              <Suspense fallback={<SignInLoading mode={panelMode()} />}>
                {/* `reason` is advisory — it only picks which half of the panel
                    leads. The server re-derives every requirement at decision
                    time, so a tampered value widens nothing.

                    `signedInHere()` is what keeps `reason=create` from leading
                    with sign-up a second time. The URL still says `create` after
                    the account exists, so a later bounce back to this screen — a
                    `login_required` replay, or a decision the server refused —
                    would otherwise reopen "Create your Musubi account" at
                    someone who has just made one, which reads as the flow having thrown
                    the new account away. Once a ceremony has happened on this
                    page, the way forward is signing in. */}
                <AuthorizeSignIn
                  initialMode={panelMode()}
                  onSuccess={() => void afterSignIn()}
                  onModeChange={setPanelShown}
                  onHoldChange={setHoldingRecovery}
                />
              </Suspense>
            </div>
          </div>
          <Show
            when={switching()}
            fallback={
              // The way back to the app, as Cancel is on every screen that
              // decides. Only on sign-in's half: sign-up's own "Sign in
              // instead" leads here, and sign-up keeps its way out disabled
              // while it sends or waits, which this button could not follow.
              // Never while a recovery session is held, which leaving loses.
              <Show when={shownHalf() === "signIn" && !holdingRecovery()}>
                <Button
                  variant="secondary"
                  size="lg"
                  class="mt-6 w-full max-md:h-11"
                  busy={deciding() === "cancel"}
                  onClick={() => void cancel()}
                >
                  {deciding() === "cancel" ? "Cancelling…" : "Cancel"}
                </Button>
              </Show>
            }
          >
            {/* A sign-in can set the new session cookie before it reports
                success, so the account screen re-reads who is signed in
                rather than trusting what it showed before. */}
            <Button
              variant="secondary"
              size="lg"
              class="mt-6 w-full max-md:h-11"
              onClick={() => {
                setSwitching(false);
                setChosenId(null);
                setPickerChoice(null);
                void refetch();
              }}
            >
              Back
            </Button>
          </Show>
        </Match>

        <Match when={screen() === "deletion"}>
          {/* The app's card, as every other screen draws it, so this screen
              loads nothing the consent screen would not. */}
          <ClientCard context={ctx()} />
          <div class="mt-6">
            <DeletionScreen
              app={{ name: clientName() ?? "the app", back: decline }}
              onKept={() => void afterKeep()}
              onSignedOut={afterDeletionSignOut}
            />
          </div>
        </Match>

        <Match when={screen() === "account"}>
          <ClientCard context={ctx()} />
          <div class="mt-6 flex flex-col gap-2">
            <AuthHeader host="page" title="Signed in as" />
            <Show when={profiles().length > 1}>
              <p class="text-muted-foreground text-meta">
                <AppName name={clientName()} /> will see the profile you pick, and only that one.
              </p>
            </Show>
          </div>
          <div class="mt-3">
            {/* One profile is not a choice: it is named, in the row a choice
                would take. Several are a choice. */}
            <Show
              when={profiles().length > 1}
              fallback={
                <Show when={selected()}>
                  {(profile) => (
                    <ProfileRow>
                      <ProfileIdentity profile={profile()} />
                    </ProfileRow>
                  )}
                </Show>
              }
            >
              <ProfileChoice
                profiles={profiles()}
                value={selectedId() ?? ""}
                onChange={(id) => setChosenId(id)}
                label="Profiles"
                disabled={submitting()}
              />
            </Show>
          </div>
          <Actions notice={notice()}>
            <Button
              size="lg"
              class="w-full max-md:h-11"
              disabled={submitting() || !selected()}
              onClick={confirmAccount}
            >
              Continue
            </Button>
            <Button
              variant="secondary"
              size="lg"
              class="w-full max-md:h-11"
              disabled={submitting()}
              onClick={() => {
                setNotice(null);
                setSwitching(true);
              }}
            >
              Use another account
            </Button>
            {/* A denial is a decision, here as on every other screen. */}
            <CancelButton deciding={deciding()} onClick={() => void cancel()} />
          </Actions>
        </Match>

        <Match when={screen() === "picker"}>
          <ClientCard context={ctx()} />
          <div class="mt-6 flex flex-col gap-2">
            <AuthHeader host="page" title="Choose a profile" />
            <p class="text-muted-foreground text-meta">
              <AppName name={clientName()} /> will see the profile you pick, and only that one.
            </p>
          </div>
          <div class="mt-3">
            <ProfileChoice
              profiles={profiles()}
              value={pickerValue()}
              onChange={(id) => setPickerChoice(id)}
              label="Profiles"
              disabled={submitting()}
            />
          </div>
          <Show when={ctx()?.linkedProfileId}>
            <p class="text-muted-foreground text-meta mt-3">
              <AppName name={clientName()} /> already knows one of these profiles. Picking a
              different one looks like a different person to it.
            </p>
          </Show>
          {/* A decline path from the picker too: without it, refusing means
              abandoning the tab, which leaves the request alive for its TTL. */}
          <Actions notice={notice()}>
            <Button
              size="lg"
              class="w-full max-md:h-11"
              disabled={submitting() || !pickerValue()}
              onClick={confirmPick}
            >
              Continue
            </Button>
            <CancelButton deciding={deciding()} onClick={() => void cancel()} />
          </Actions>
        </Match>

        <Match when={screen() === "consent"}>
          <ClientCard context={ctx()} />

          <ul class="mt-6 flex flex-col gap-3">
            <For each={ctx()?.scopes ?? []}>
              {(scope) => (
                <li>
                  <Card padding="sm">
                    <p class="text-foreground text-body font-medium">{scopeLabel(scope)}</p>
                    <Show when={scopeDetail(scope)}>
                      {(detail) => <p class="text-muted-foreground text-meta mt-1">{detail()}</p>}
                    </Show>
                  </Card>
                </li>
              )}
            </For>
          </ul>

          {/* The profile the app will see, on screen whenever Allow is. */}
          <Show when={selected()}>
            {(profile) => (
              <ProfileRow class="mt-6 flex items-center gap-3">
                <span class="min-w-0 flex-1">
                  <ProfileIdentity profile={profile()} />
                </span>
                <Show when={profiles().length > 1}>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="shrink-0 max-md:h-10"
                    disabled={submitting()}
                    onClick={openPicker}
                  >
                    Change
                  </Button>
                </Show>
              </ProfileRow>
            )}
          </Show>

          <Actions notice={notice()}>
            {/* Busy for its own wait; the other reason, a profile off
                screen, applies only while idle (DESIGN.md §Busy buttons). */}
            <Button
              size="lg"
              class="w-full max-md:h-11"
              busy={deciding() === "allow"}
              disabled={deciding() === "cancel" || (deciding() === null && !selected())}
              onClick={() => void allow()}
            >
              {deciding() === "allow" ? "Allowing…" : "Allow"}
            </Button>
            <CancelButton deciding={deciding()} onClick={() => void cancel()} />
          </Actions>
          <p class="text-muted-foreground text-meta mt-3 text-center">
            You can undo this later in your {PRODUCT_NAME} settings.
          </p>
        </Match>
      </Switch>
      {/* The legal pages, under every screen. Each opens in a tab of its own,
          as sign-up's links do, so the request on this one keeps its place;
          `noreferrer` keeps this address, request id and all, off the
          request for the page. */}
      <footer class="mt-10 flex justify-center">
        <a
          href="/terms"
          target="_blank"
          rel="noopener noreferrer"
          class={clsx(buttonVariants({ variant: "link", size: "sm" }), "max-md:h-10")}
        >
          Terms
        </a>
        <a
          href="/privacy"
          target="_blank"
          rel="noopener noreferrer"
          class={clsx(buttonVariants({ variant: "link", size: "sm" }), "max-md:h-10")}
        >
          Privacy
        </a>
      </footer>
    </main>
  );
}

/**
 * A screen's Cancel: back to the app with a refusal, busy with "Cancelling…"
 * while the decline is out, and disabled while Allow's decision is.
 */
function CancelButton(props: { deciding: "allow" | "cancel" | null; onClick: () => void }) {
  return (
    <Button
      variant="secondary"
      size="lg"
      class="w-full max-md:h-11"
      busy={props.deciding === "cancel"}
      disabled={props.deciding === "allow"}
      onClick={() => props.onClick()}
    >
      {props.deciding === "cancel" ? "Cancelling…" : "Cancel"}
    </Button>
  );
}

/**
 * The deletion screen once its chunk is in; until then the shape of its card
 * (the line naming the app and four buttons, as the screen draws them), and if
 * the chunk fails, its heading and the failed-load line, as the shell's own
 * window screen does (`App.tsx`, `WindowScreen`), and Back to the app, which
 * needs none of that code, so the app still hears the refusal a Cancel sends.
 */
function DeletionScreen(props: {
  app: { name: string; back: () => Promise<void> };
  onKept: () => void;
  onSignedOut: () => void;
}) {
  const [state, setState] = createSignal<"loading" | "ready" | "failed">("loading");
  AuthorizeDeletionWindow.preload().then(
    () => setState("ready"),
    () => setState("failed"),
  );
  const [leaving, setLeaving] = createSignal(false);
  const [backError, setBackError] = createSignal<unknown>(null);
  async function back() {
    if (leaving()) return;
    setBackError(null);
    setLeaving(true);
    try {
      await props.app.back();
    } catch (err) {
      setBackError(err);
      setLeaving(false);
    }
  }
  return (
    <Show
      when={state() === "ready"}
      fallback={
        <Card padding="lg" class="flex flex-col gap-6">
          <WindowLoading failed={state() === "failed"} app={props.app.name} />
          <Show when={state() === "failed"}>
            <BackError name={props.app.name} error={backError()} />
            <Button
              size="lg"
              class="w-full max-md:h-11"
              busy={leaving()}
              onClick={() => void back()}
            >
              <BackLabel name={props.app.name} leaving={leaving()} />
            </Button>
          </Show>
        </Card>
      }
    >
      <AuthorizeDeletionWindow
        app={props.app}
        onKept={props.onKept}
        onSignedOut={props.onSignedOut}
      />
    </Show>
  );
}

/**
 * The screen's one notice: guidance or a failure the screen's own action
 * caused, announced as it appears. Every screen that decides draws it in the
 * same place, directly above its actions (on the sign-in screen, above the
 * panel), so a reader finds it where they acted.
 */
function NoticeSlot(props: { notice: PageNotice | null }) {
  return (
    <Show when={props.notice}>
      {(notice) => (
        <Notice tone={notice().tone} size="inline" alert>
          {notice().text}
        </Notice>
      )}
    </Show>
  );
}

/**
 * A screen's notice and its actions: one column of buttons as wide as the
 * page's column, the screen's one next step first and Cancel last, 24px under
 * what they act on.
 */
function Actions(props: { notice: PageNotice | null; children: JSX.Element }) {
  return (
    <div class="mt-6 flex flex-col gap-4">
      <NoticeSlot notice={props.notice} />
      <div class="flex flex-col gap-2">{props.children}</div>
    </div>
  );
}

/**
 * An app's name inside a sentence: its own words, so it breaks anywhere and
 * is never translated.
 */
function AppName(props: { name: string | null }) {
  return (
    <span class="wrap-anywhere" translate="no">
      {props.name}
    </span>
  );
}

function ClientCard(props: { context: AuthorizeContext | undefined }) {
  const client = () => props.context?.client;
  return (
    <div class="flex flex-col items-center text-center">
      {/* The logo URL is untrusted input — render it as an image source and
          nothing else, never interpolated into markup. */}
      <Show when={safeAvatarUrl(client()?.logoUrl)}>
        {(url) => (
          <img
            src={url()}
            alt=""
            class="border-border mb-4 h-12 w-12 rounded-lg border object-cover"
            referrerpolicy="no-referrer"
          />
        )}
      </Show>
      {/* The app's name leads the screen, over the panel's 14px heading. It
          is the app's own words, so it breaks anywhere rather than widen the
          column, and the checks under it stay in view. */}
      <h1 class="text-foreground text-display font-medium wrap-anywhere" translate="no">
        {client()?.name}
      </h1>
      <p class="text-muted-foreground text-body mt-1">wants to use your {PRODUCT_NAME} account</p>
      {/* Verifiable identity signal. The name above is self-asserted and can
          impersonate a first-party app; the redirect host is what the client
          actually registered, and third-party clients are called out so a
          look-alike cannot pass itself off as a first-party app. */}
      <Show
        when={client()?.firstParty}
        fallback={
          <p class="text-muted-foreground text-meta mt-3 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
            {/* The word at 500, as the consent screen's other marker is: it
                stands beside a name the app chose for itself. */}
            <Chip variant="outline" treatment="tag">
              <span class="font-medium">Third-party app</span>
            </Chip>
            <Show when={client()?.redirectDomain}>
              {(domain) => (
                <span>
                  sends you to <span class="text-foreground font-medium">{domain()}</span>
                </span>
              )}
            </Show>
          </p>
        }
      >
        <p class="text-meta text-success mt-3 font-medium">Verified by {PRODUCT_NAME}</p>
      </Show>
    </div>
  );
}

/**
 * The sign-in panel's place while its code loads, in the shape of the half
 * that leads: sign-in's heading, its one labelled field, Continue and "Lost
 * your passkey?", then the "Create one" line under the panel; or sign-up's
 * heading beside "Sign in instead", its four labelled fields, the agreement
 * line and the button. Words that wrap stay words, so they wrap where the
 * panel's do: the heading, in `AuthHeader`'s page classes, the handle's and
 * the date of birth's hints and the agreement line. Labels, fields
 * and buttons, which never wrap, are blocks, each the height the panel draws
 * it (a 14px label; the email's is 16px, the height of the button beside it).
 * "Sign in instead" is 40px tall below `md` and 32px from it, so it gets a
 * block for each. A Suspense fallback goes when the panel lands, and nothing
 * holds both, so this wrapper carries `aria-busy`.
 */
function SignInLoading(props: { mode: "register" | "signIn" }) {
  const register = () => props.mode === "register";
  const fields = () =>
    register()
      ? [
          { label: 4, hint: undefined },
          {
            label: 3.5,
            hint: HANDLE_HINT,
          },
          { label: 3.5, hint: "You must be 13 or older to create an account." },
          { label: 3.5, hint: undefined },
        ]
      : [{ label: 3.5, hint: undefined }];
  return (
    <div aria-busy="true">
      <div class="flex items-center justify-between gap-3">
        {/* `AuthHeader`'s page title, class for class. */}
        <h2 class="text-ui-ink text-ui-md font-ui-title wrap-anywhere">
          {register() ? `Create your ${PRODUCT_NAME} account` : `Sign in to ${PRODUCT_NAME}`}
        </h2>
        <Show when={register()}>
          {/* "Sign in instead", as wide as the button, so the heading wraps as it does. */}
          <ResponsiveSkeleton
            standsFor="control"
            width={SIGN_IN_INSTEAD_WIDTH}
            height={8}
            phoneHeight={10}
            class="shrink-0"
          />
        </Show>
      </div>
      <div class="flex flex-col gap-4 pt-6">
        <For each={fields()}>
          {(field) => (
            <div class="flex flex-col gap-1.5">
              <Skeleton standsFor="line" width={28} height={field.label} />
              <Skeleton standsFor="field" height={9} />
              <Show when={field.hint}>
                {(hint) => (
                  <p class="font-ui-body text-ui-ink-secondary text-ui-xs leading-ui-snug">
                    {hint()}
                  </p>
                )}
              </Show>
            </div>
          )}
        </For>
        <Show when={register()}>
          {/* The agreement line in `Register`'s classes; its two links take
              the line's size, so plain words wrap where they do. */}
          <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
            By creating an account you agree to the Terms of Service and acknowledge the Privacy
            Notice.
          </p>
        </Show>
        <Skeleton standsFor="control" height={9} />
        <Show when={!register()}>
          <Skeleton standsFor="control" width={35} height={8} class="self-center" />
        </Show>
      </div>
      <Show when={!register()}>
        <div class="mt-6">
          <Skeleton standsFor="line" width={40} height={4.5} class="mx-auto" />
        </div>
      </Show>
    </div>
  );
}

/** "Sign in instead" as a `ghost` `sm` Button draws it, in spacing steps. */
const SIGN_IN_INSTEAD_WIDTH = 29;
