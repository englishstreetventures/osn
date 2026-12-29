import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { writeStoredWait } from "@osn/auth-ui/pending-recovery";
import { hasPendingSignUp } from "@osn/auth-ui/pending-sign-up";
import type { AuthorizeContext } from "@osn/client";
import { AuthorizeError, describeAuthError } from "@osn/client";
import { clsx } from "@shared/ui/lib/utils";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Chip } from "@shared/ui/ui/chip";
import { Notice, type NoticeTone } from "@shared/ui/ui/notice";
import { useSearchParams } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js";

import { BackError, BackLabel } from "../components/DeletionWindowBack";
import { WindowLoading } from "../components/DeletionWindowFrame";
import { ProfileChoice, ProfileIdentity, ProfileRow } from "../components/ProfileChoice";
import { SignInLoading } from "../components/SignInLoading";
import { SplashOrb } from "../components/SplashOrb";
import { PRODUCT_NAME } from "../lib/auth";
import { authorizeClient } from "../lib/authorize";
import { usePageTitle } from "../lib/page-title";
import { createRead } from "../lib/read";
import { scopeDetail, scopeLabel } from "../lib/scopes";
import { warmSignUp } from "../lib/sign-up";
import { safeAvatarUrl } from "../lib/utils";

const REQUEST_PATTERN = /^oar_[a-f0-9]{12}$/;

const AuthorizeSignIn = lazy(() =>
  import("../components/AuthorizeSignIn").then((m) => ({ default: m.AuthorizeSignIn })),
);

const AuthorizeDeletionWindow = lazy(() =>
  import("../components/AuthorizeDeletionWindow").then((m) => ({
    default: m.AuthorizeDeletionWindow,
  })),
);

function navigateTo(url: string) {
  window.location.assign(url);
}

type Screen =
  | "loading"
  | "signingIn"
  | "signedOut"
  | "account"
  | "chooser"
  | "consent"
  | "deletion"
  | "redirecting"
  | "dead"
  | "error";

const SCREEN_ANNOUNCEMENT = {
  loading: "Checking this request.",
  signingIn: "Signing you in.",
  signedOut: "Sign in to continue.",
  account: "Check the account to use.",
  chooser: "Choose a profile.",
  consent: "Review what this app is asking for.",
  deletion: "Your account is set to be deleted.",
  redirecting: "Taking you back to the app.",
  dead: "This sign-in request cannot continue.",
  error: null,
} satisfies Record<Screen, string | null>;

const SCREEN_TITLE = {
  loading: "Checking this request",
  signingIn: "Signing you in",
  signedOut: "Sign in",
  account: "Choose an account",
  chooser: "Choose a profile",
  consent: "Review access",
  deletion: "Your account is set to be deleted",
  redirecting: "Taking you back",
  dead: "Request ended",
  error: "Could not load this request",
} satisfies Record<Screen, string>;

const SPLASH_WORDS = new Map<Screen, string>([
  ["loading", "Checking this request…"],
  ["signingIn", "Signing you in…"],
  ["redirecting", "Taking you back…"],
]);

const SIGN_UP_TITLE = "Create your account";

const USED_OR_EXPIRED = "This request has already been used or has expired.";

type Ending = { heading: string; lead?: string };

const ENDINGS = {
  invalidLink: { heading: "This sign-in link is not valid." },
  invalidClient: { heading: "This app is no longer able to sign you in." },
  tooManySignIns: {
    heading: "This app keeps asking for a newer sign-in than we can provide.",
  },
  stillPending: { heading: "Your account is back, but this sign-in can't carry on." },
} satisfies Record<string, Ending>;

type PageNotice = { tone: Extract<NoticeTone, "info" | "danger">; text: string };

const ANOTHER_ACCOUNT: PageNotice = {
  tone: "info",
  text: "Sign in with the account you want to use.",
};

const DIFFERENT_ACCOUNT: PageNotice = {
  tone: "info",
  text: "You signed in as a different account — check this before continuing.",
};

const CONSENT_FIRST: PageNotice = { tone: "info", text: "This app needs your OK first." };

type AnswerFrom = "chooser" | "account" | "consent";

interface Answer {
  readonly profileId: string;
  readonly from: AnswerFrom;
}

type Deciding = "allow" | "continue" | "cancel";

const isSameAccount = (before: AuthorizeContext, after: AuthorizeContext) =>
  after.profiles.some(({ id }) => before.profiles.some((profile) => profile.id === id));

const CONSENT_READ_MS = 500;

export function AuthorizePage() {
  const [params] = useSearchParams();
  const requestId = createMemo(() => {
    const raw = params.request;
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === "string" && REQUEST_PATTERN.test(value) ? value : null;
  });
  const reason = createMemo(() => {
    const raw = params.reason;
    return Array.isArray(raw) ? raw[0] : raw;
  });

  const inflightRead = new AbortController();
  onCleanup(() => inflightRead.abort());

  const context = createRead(requestId, (id) =>
    authorizeClient.getContext(id, { signal: inflightRead.signal }),
  );

  const [chosenId, setChosenId] = createSignal<string | null>(null);
  const [tickedId, setTickedId] = createSignal<string | null>(null);
  const [changing, setChanging] = createSignal(false);
  const [showsAll, setShowsAll] = createSignal(false);
  const [deciding, setDeciding] = createSignal<Deciding | null>(null);
  const submitting = () => deciding() !== null;
  const [redirecting, setRedirecting] = createSignal(false);
  const [reauth, setReauth] = createSignal(false);
  const MAX_REAUTH_ATTEMPTS = 2;
  const [reauthCount, setReauthCount] = createSignal(0);
  const [signedInHere, setSignedInHere] = createSignal(false);
  const panelMode = (): "register" | "signIn" =>
    (reason() === "create" || hasPendingSignUp()) && !signedInHere() ? "register" : "signIn";
  const [accountConfirmed, setAccountConfirmed] = createSignal(false);
  const [switching, setSwitching] = createSignal(false);
  const [held, setHeld] = createSignal<Answer | null>(null);
  const [resumed, setResumed] = createSignal<Exclude<AnswerFrom, "consent"> | null>(null);
  const [refusedId, setRefusedId] = createSignal<string | null>(null);
  const [panelShown, setPanelShown] = createSignal<"register" | "signIn" | null>(null, {
    ownedWrite: true,
  });
  const [holdingRecovery, setHoldingRecovery] = createSignal(false, { ownedWrite: true });
  const [keptHere, setKeptHere] = createSignal(false);
  const [answering, setAnswering] = createSignal<"opening" | "asking" | null>(null);
  let declinePressed = false;
  const [fatal, setFatal] = createSignal<Ending | null>(null);
  const [notice, setNotice] = createSignal<PageNotice | null>(null);
  const [consentIsNew, setConsentIsNew] = createSignal(false);
  let consentRead: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(consentRead));

  const ctx = (): AuthorizeContext | undefined => (context.error() ? undefined : context());
  const profiles = () => ctx()?.profiles ?? [];

  const listed = (id: string | null | undefined) =>
    id && profiles().some((p) => p.id === id) ? id : null;
  const known = createMemo(() =>
    profiles().filter((profile) => ctx()?.linkedProfileIds.includes(profile.id)),
  );
  const unknown = createMemo(() => profiles().filter((profile) => !known().includes(profile)));
  const onlyKnownId = () => (known().length === 1 ? known()[0]!.id : null);
  const selectedId = createMemo(
    () => listed(chosenId()) ?? onlyKnownId() ?? profiles()[0]?.id ?? null,
  );
  const selected = createMemo(() => profiles().find((p) => p.id === selectedId()) ?? null);

  const mustChoose = createMemo(() => {
    if (profiles().length < 2) return false;
    if (changing() || resumed() === "chooser") return true;
    return ctx()?.chooseProfile === true && listed(chosenId()) === null;
  });
  const startsTicked = () => {
    if (known().length > 0) return onlyKnownId();
    return ctx()?.client.firstParty ? ctx()?.mainProfileId : null;
  };
  const chooserId = createMemo(
    () => listed(tickedId()) ?? listed(chosenId()) ?? listed(startsTicked()),
  );
  const heldBack = createMemo(() => {
    if (known().length < 2 || showsAll()) return [];
    return unknown().some((profile) => profile.id === chooserId()) ? [] : unknown();
  });
  const offered = createMemo(() => {
    if (known().length < 2) return profiles();
    return heldBack().length > 0 ? known() : [...known(), ...unknown()];
  });

  const clientName = createMemo<string | null>((last) => ctx()?.client.name ?? last ?? null);

  const usedOrExpired = (): Ending =>
    keptHere()
      ? { heading: USED_OR_EXPIRED, lead: "Your account is back." }
      : { heading: USED_OR_EXPIRED };

  const endingFor = (err: AuthorizeError): Ending =>
    err.code === "invalid_client" ? ENDINGS.invalidClient : usedOrExpired();

  const ending = createMemo((): Ending | null => {
    if (fatal()) return fatal();
    if (requestId() === null) return ENDINGS.invalidLink;
    const err = context.error();
    if (err instanceof AuthorizeError && err.terminal) return endingFor(err);
    return null;
  });

  const loadError = createMemo(() => {
    const err = context.error();
    if (!err || (err instanceof AuthorizeError && err.terminal)) return null;
    return describeAuthError(err);
  });

  const asksAccount = () => reason() === "select_account" && !accountConfirmed() && !signedInHere();

  const ownAppProfileId = createMemo((): string | null => {
    const now = ctx();
    if (!now?.signedIn || now.pendingDeletion || !now.client.firstParty) return null;
    if (now.chooseProfile || chosenId() !== null || !(signedInHere() || keptHere())) return null;
    const id = onlyKnownId() ?? (profiles().length === 1 ? profiles()[0]!.id : null);
    return id !== null && now.readyProfileIds.includes(id) ? id : null;
  });

  const ownApp = createMemo(() => {
    const client = ctx()?.client;
    return client?.firstParty ? client : null;
  });

  const screen = createMemo((was?: Screen): Screen => {
    if (redirecting()) return "redirecting";
    if (ending()) return "dead";
    if (loadError()) return "error";
    if (context.loading() || answering() || !ctx()) {
      const opening = answering() === "opening" || was === "signingIn";
      return opening && ownApp() ? "signingIn" : "loading";
    }
    const fresh = reason() === "login" || reason() === "create";
    if (!ctx()!.signedIn || reauth() || switching() || (fresh && !signedInHere())) {
      return "signedOut";
    }
    if (ctx()!.pendingDeletion) return "deletion";
    if (mustChoose()) return "chooser";
    if (profiles().length === 1 && (resumed() === "account" || asksAccount())) return "account";
    if (ownAppProfileId() !== null) return profiles().length === 1 ? "account" : "chooser";
    return "consent";
  });

  const drawsOrb = createMemo<boolean>(
    (was) => screen() === "signingIn" || (screen() === "redirecting" && was === true),
  );

  const shownHalf = () => panelShown() ?? panelMode();
  usePageTitle(() =>
    screen() === "signedOut" && shownHalf() === "register" ? SIGN_UP_TITLE : SCREEN_TITLE[screen()],
  );

  createEffect(
    () => screen() === "signedOut" && panelMode() === "register",
    (wanted) => {
      if (wanted) warmSignUp();
    },
  );

  const [retried, setRetried] = createSignal(false);

  const announcement = () => {
    const now = screen();
    if (now !== "error") return SCREEN_ANNOUNCEMENT[now];
    if (context.loading()) return SCREEN_ANNOUNCEMENT.loading;
    return retried() ? loadError() : null;
  };

  function retryLoad() {
    if (context.loading()) return;
    setRetried(true);
    void reread();
  }

  function startAfresh() {
    setChosenId(null);
    setTickedId(null);
    setShowsAll(false);
    setChanging(false);
    setAccountConfirmed(false);
    setResumed(null);
    setRefusedId(null);
  }

  function leadToConsent(profileId: string) {
    setChosenId(profileId);
    setTickedId(null);
    setChanging(false);
    setAccountConfirmed(true);
    setResumed(null);
    setConsentIsNew(true);
    clearTimeout(consentRead);
    consentRead = setTimeout(() => setConsentIsNew(false), CONSENT_READ_MS);
  }

  function tick(profileId: string) {
    if (heldBack().length === 0) setShowsAll(true);
    setTickedId(profileId);
  }

  function sayDifferentAccount() {
    const now = ctx();
    if (now?.signedIn && !now.pendingDeletion) setNotice(DIFFERENT_ACCOUNT);
  }

  async function reread(expected = false): Promise<boolean> {
    const before = context();
    await context.reread();
    const now = ctx();
    if (!now) return false;
    if (!before || !isSameAccount(before, now)) {
      startAfresh();
      if (before?.signedIn && !expected) sayDifferentAccount();
      return false;
    }
    const profileId = refusedId();
    if (profileId === null) return true;
    if (!listed(profileId)) {
      startAfresh();
      return true;
    }
    setRefusedId(null);
    leadToConsent(profileId);
    setNotice(CONSENT_FIRST);
    return true;
  }

  function softFail(message: string) {
    setNotice({ tone: "danger", text: message });
    setDeciding(null);
  }

  async function approve(answer: Answer) {
    const id = requestId();
    if (!id || submitting()) return;
    declinePressed = false;
    const consentShown = answer.from === "consent";
    setDeciding(consentShown ? "allow" : "continue");
    setNotice(null);
    try {
      const { redirectTo } = await authorizeClient.submitDecision({
        requestId: id,
        profileId: answer.profileId,
        approved: true,
        consentShown,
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
          setDeciding(null);
          void reread();
          return;
        }
        if (err.code === "consent_required") {
          setRefusedId(answer.profileId);
          setDeciding(null);
          void reread();
          return;
        }
        if (err.needsSignIn) {
          if (reauthCount() >= MAX_REAUTH_ATTEMPTS) {
            setFatal(ENDINGS.tooManySignIns);
            setDeciding(null);
            return;
          }
          setReauthCount((n) => n + 1);
          setHeld(answer);
          setReauth(true);
          setDeciding(null);
          setNotice({ tone: "info", text: "Please sign in again to continue." });
          return;
        }
      }
      softFail(describeAuthError(err));
    }
  }

  const holdSplash = (asks: boolean) => setAnswering(asks || declinePressed ? "asking" : "opening");

  async function answerOwnApp() {
    const profileId = ownAppProfileId();
    const asks = mustChoose() || asksAccount() || (tickedId() ?? profileId) !== profileId;
    if (profileId !== null && !asks && !declinePressed) {
      await approve({ profileId, from: profiles().length === 1 ? "account" : "chooser" });
    }
  }

  function allow() {
    const profileId = selectedId();
    if (profileId) void approve({ profileId, from: "consent" });
  }

  async function decline(): Promise<void> {
    const id = requestId();
    if (!id) return;
    declinePressed = true;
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

  async function afterSignIn() {
    if (screen() !== "signedOut") {
      if (!submitting()) await reread();
      return;
    }
    setReauth(false);
    setSwitching(false);
    setSignedInHere(true);
    setNotice(null);
    const answer = held();
    setHeld(null);
    if (answer?.from === "consent") setChosenId(answer.profileId);
    else if (answer) setResumed(answer.from);
    if (!answer || ownApp()) holdSplash(false);
    const isSame = await reread(answer === null);
    if (!isSame || (answer && !listed(answer.profileId))) startAfresh();
    else if (answer && !declinePressed) await approve(answer);
    if (!answer) await answerOwnApp();
    setAnswering(null);
  }

  async function afterKeep(pressed: boolean) {
    if (switching() || reauth()) return;
    setKeptHere(true);
    setNotice(null);
    if (pressed) holdSplash(asksAccount() || chosenId() !== null);
    const isSame = await reread();
    if (ctx()?.pendingDeletion) setFatal(ENDINGS.stillPending);
    if (pressed && isSame) await answerOwnApp();
    setAnswering(null);
  }

  function afterDeletionSignOut() {
    setNotice(null);
    startAfresh();
    void reread();
  }

  function continueAs(profileId: string | null, from: Exclude<AnswerFrom, "consent">) {
    if (!profileId || submitting()) return;
    if (changing() || !ctx()?.readyProfileIds.includes(profileId)) {
      leadToConsent(profileId);
      setNotice(null);
      return;
    }
    setTickedId(profileId);
    void approve({ profileId, from });
  }

  function switchAccount() {
    declinePressed = false;
    setNotice(null);
    setSwitching(true);
  }

  function changeProfile() {
    setNotice(null);
    setChanging(true);
  }

  return (
    <main class="mx-auto flex min-h-dvh w-full max-w-md shrink-0 flex-col justify-center px-6 py-10">
      <output class="sr-only" aria-live="polite">
        {announcement()}
      </output>
      <Switch>
        <Match when={SPLASH_WORDS.has(screen())}>
          <Splash app={ownApp()} orb={drawsOrb()}>
            {SPLASH_WORDS.get(screen())}
          </Splash>
        </Match>

        <Match when={screen() === "dead"}>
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
            <a
              href="/"
              class={clsx(
                buttonVariants({ variant: "secondary", size: "lg" }),
                "w-full max-md:h-11",
              )}
            >
              Go to {PRODUCT_NAME}
            </a>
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
            <Button
              size="lg"
              class="w-full max-md:h-11"
              busy={context.loading()}
              onClick={retryLoad}
            >
              {context.loading() ? "Checking…" : "Try again"}
            </Button>
          </Card>
        </Match>

        <Match when={screen() === "signedOut"}>
          <ClientCard context={ctx()} />
          <div class="mt-6 flex flex-col gap-4">
            <NoticeSlot notice={notice() ?? (switching() ? ANOTHER_ACCOUNT : null)} />
            <div inert={deciding() === "cancel" || undefined}>
              <Loading fallback={<SignInLoading mode={panelMode()} />}>
                <AuthorizeSignIn
                  initialMode={panelMode()}
                  onSuccess={() => void afterSignIn()}
                  onModeChange={setPanelShown}
                  onHoldChange={setHoldingRecovery}
                />
              </Loading>
            </div>
          </div>
          <Show
            when={switching()}
            fallback={
              <Show when={shownHalf() === "signIn" && !holdingRecovery()}>
                <div class="mt-6">
                  <CancelButton deciding={deciding()} onClick={() => void cancel()} />
                </div>
              </Show>
            }
          >
            <Button
              variant="secondary"
              size="lg"
              class="mt-6 w-full max-md:h-11"
              onClick={() => {
                setSwitching(false);
                startAfresh();
                void reread();
              }}
            >
              Back
            </Button>
          </Show>
        </Match>

        <Match when={screen() === "deletion"}>
          <ClientCard context={ctx()} />
          <div class="mt-6">
            <DeletionScreen
              app={{ name: clientName() ?? "the app", back: decline }}
              onKept={(pressed) => void afterKeep(pressed)}
              onSignedOut={afterDeletionSignOut}
            />
          </div>
        </Match>

        <Match when={screen() === "account"}>
          <ClientCard context={ctx()} />
          <div class="mt-6">
            <AuthHeader host="page" title="Signed in as" />
          </div>
          <Show when={selected()}>
            {(profile) => (
              <ProfileRow class="mt-3">
                <ProfileIdentity profile={profile()} />
              </ProfileRow>
            )}
          </Show>
          <Actions notice={notice()}>
            <ContinueActions
              deciding={deciding()}
              ready={selected() !== null}
              onContinue={() => continueAs(selectedId(), "account")}
              onAnotherAccount={switchAccount}
              onCancel={() => void cancel()}
            />
          </Actions>
        </Match>

        <Match when={screen() === "chooser"}>
          <ClientCard context={ctx()} />
          <div class="mt-6 flex flex-col gap-2">
            <AuthHeader host="page" title="Choose a profile" />
            <p class="text-muted-foreground text-meta">
              <AppName name={clientName()} /> <PickSays known={known().length} />
            </p>
          </div>
          <div class="mt-3">
            <ProfileChoice
              profiles={offered()}
              value={chooserId() ?? ""}
              onChange={tick}
              label="Profiles"
              mainId={ctx()?.mainProfileId}
              more={heldBack()}
              onShowMore={() => setShowsAll(true)}
              disabled={submitting()}
            />
          </div>
          <Show when={known().length > 0}>
            <p class="text-muted-foreground text-meta mt-3">
              <AppName name={clientName()} />{" "}
              {known().length === 1
                ? "already knows one of these profiles. Picking a different one looks like a different person to it."
                : "already knows more than one of these profiles, and may be able to tell they are yours."}
              <Show when={known().length > 1 && offered().length > known().length}>
                {" "}
                Picking one it doesn't know adds another.
              </Show>
            </p>
          </Show>
          <Actions notice={notice()}>
            <ContinueActions
              deciding={deciding()}
              ready={chooserId() !== null}
              onContinue={() => continueAs(chooserId(), "chooser")}
              onAnotherAccount={switchAccount}
              onCancel={() => void cancel()}
            />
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

          <Show when={selected()}>
            {(profile) => (
              <ProfileRow class="mt-6 flex items-center gap-3">
                <span class="min-w-0 flex-1">
                  <ProfileIdentity
                    profile={profile()}
                    isMain={profiles().length > 1 && profile().id === ctx()?.mainProfileId}
                  />
                </span>
                <Show when={profiles().length > 1}>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="shrink-0 max-md:h-10"
                    disabled={submitting()}
                    onClick={changeProfile}
                  >
                    Change
                  </Button>
                </Show>
              </ProfileRow>
            )}
          </Show>

          <Actions notice={notice()} deafToPointer={consentIsNew()}>
            <Button
              size="lg"
              class="w-full max-md:h-11"
              busy={deciding() === "allow"}
              disabled={deciding() === "cancel" || (deciding() === null && !selected())}
              onClick={allow}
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

function ContinueActions(props: {
  deciding: Deciding | null;
  ready: boolean;
  onContinue: () => void;
  onAnotherAccount: () => void;
  onCancel: () => void;
}) {
  const continuing = () => props.deciding === "continue";
  return (
    <>
      <Button
        size="lg"
        class="w-full max-md:h-11"
        busy={continuing()}
        disabled={!continuing() && (props.deciding !== null || !props.ready)}
        onClick={() => props.onContinue()}
      >
        {continuing() ? "Continuing…" : "Continue"}
      </Button>
      <Button
        variant="secondary"
        size="lg"
        class="w-full max-md:h-11"
        disabled={props.deciding !== null}
        onClick={() => props.onAnotherAccount()}
      >
        Use another account
      </Button>
      <CancelButton deciding={props.deciding} onClick={() => props.onCancel()} />
    </>
  );
}

function CancelButton(props: { deciding: Deciding | null; onClick: () => void }) {
  return (
    <Button
      variant="secondary"
      size="lg"
      class="w-full max-md:h-11"
      busy={props.deciding === "cancel"}
      disabled={props.deciding !== null && props.deciding !== "cancel"}
      onClick={() => props.onClick()}
    >
      {props.deciding === "cancel" ? "Cancelling…" : "Cancel"}
    </Button>
  );
}

function DeletionScreen(props: {
  app: { name: string; back: () => Promise<void> };
  onKept: (pressed: boolean) => void;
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

function Actions(props: {
  notice: PageNotice | null;
  deafToPointer?: boolean;
  children: JSX.Element;
}) {
  return (
    <div class="mt-6 flex flex-col gap-4">
      <NoticeSlot notice={props.notice} />
      <div
        class={clsx(
          "flex flex-col gap-2",
          props.deafToPointer && "pointer-events-none select-none",
        )}
      >
        {props.children}
      </div>
    </div>
  );
}

function AppName(props: { name: string | null }) {
  return (
    <span class="wrap-anywhere" translate="no">
      {props.name}
    </span>
  );
}

function PickSays(props: { known: number }) {
  return (
    <>
      {props.known > 1
        ? "will sign you in as the profile you pick."
        : "will see the profile you pick, and only that one."}
    </>
  );
}

function ClientName(props: { name: string | undefined; logoUrl: string | null | undefined }) {
  return (
    <>
      <Show when={safeAvatarUrl(props.logoUrl)}>
        {(url) => (
          <img
            src={url()}
            alt=""
            class="border-border mb-4 h-12 w-12 rounded-lg border object-cover"
            referrerpolicy="no-referrer"
          />
        )}
      </Show>
      <h1 class="text-foreground text-display font-medium wrap-anywhere" translate="no">
        {props.name}
      </h1>
    </>
  );
}

function Splash(props: {
  app: { name: string; logoUrl: string | null } | null;
  orb: boolean;
  children: JSX.Element;
}) {
  return (
    <div class="flex flex-col items-center text-center">
      <Show when={props.orb}>
        <SplashOrb />
      </Show>
      <Show when={props.app}>
        {(app) => <ClientName name={app().name} logoUrl={app().logoUrl} />}
      </Show>
      <p class={clsx("text-muted-foreground text-body", props.app && "mt-1")}>{props.children}</p>
    </div>
  );
}

function ClientCard(props: { context: AuthorizeContext | undefined }) {
  const client = () => props.context?.client;
  return (
    <div class="flex flex-col items-center text-center">
      <ClientName name={client()?.name} logoUrl={client()?.logoUrl} />
      <p class="text-muted-foreground text-body mt-1">wants to use your {PRODUCT_NAME} account</p>
      <Show
        when={client()?.firstParty}
        fallback={
          <p class="text-muted-foreground text-meta mt-3 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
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
