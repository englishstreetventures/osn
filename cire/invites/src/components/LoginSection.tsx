import type { ColorScheme } from "@cire/theme";
import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import Reveal from "@cire/ui/reveal";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  lazy,
  Loading,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";

import { createClaimCode } from "./claim-code";
import { hasClaimedHint, hasPlusOneHint, noteClaimed, signOut } from "./claim-session";
import {
  chooseMember,
  chosenMember,
  hasMemberStep,
  notYou,
  withChosenMember,
  withMemberMail,
  withoutMember,
} from "./household-member";
import { inviteProgress } from "./invite-progress";
import { filterThemeVars } from "./invite-theme";
import { invitedMembers, isPlusOne } from "./plus-one";
import { moveFocus, pressedByPointer } from "./quiet-focus";
import { REPLIES_OWED, setReturningHousehold, WELCOME_BACK } from "./returning-household";
import type { RsvpDeadlineState } from "./rsvp-deadline";
import { RsvpDeadlineNotice } from "./RsvpDeadlineNotice";
import { TurnstileWidget, turnstileEnabled, type TurnstileControls } from "./TurnstileWidget";
import type { AccountLinkState, ClaimResult, MailDelivery } from "./types";
import { readAccountLink, readMemberMail } from "./utils";

const PulseAccountLink = lazy(() =>
  import("./PulseAccountLink").then((m) => ({ default: m.PulseAccountLink })),
);

const PlusOnePrompt = lazy(() =>
  import("./PlusOnePrompt").then((m) => ({ default: m.PlusOnePrompt })),
);

const GuestEmailBox = lazy(() =>
  import("./GuestEmailBox").then((m) => ({ default: m.GuestEmailBox })),
);

function warmHouseholdControls(plusOne: boolean): void {
  void PulseAccountLink.preload().catch(() => {});
  void GuestEmailBox.preload().catch(() => {});
  if (plusOne) void PlusOnePrompt.preload().catch(() => {});
}

function hasPlusOneToOffer(result: ClaimResult): boolean {
  return result.members.some((m) => m.plusOneAllowed === true || isPlusOne(m));
}

/**
 * How the claim and welcome panel sits on the page. The values are the
 * words the organiser's frame preview uses for the same section
 * (`cire/host/src/components/invite/frame-layout.ts`).
 *
 * - `band` — a full-bleed section on a centred column (classic).
 * - `panel` — an inset bordered card, centred on phones and flush with the
 *   page's left gutter from `md` up (gala).
 * - `framed` — a centred double-bordered stationery card on the page ground
 *   (atelier).
 */
export type LoginSectionLayout = "band" | "panel" | "framed";

interface LayoutClasses {
  section: string;
  column: string;
  card: string | null;
  headingSize: string;
  greeting: string;
  form: string;
  measure: string;
  line: string;
  box: string;
}

const LAYOUTS = {
  band: {
    section: "border-border border-b px-6 py-16 md:px-8 md:py-20",
    column: "max-w-column-lg md:max-w-column-xl mx-auto text-center",
    card: null,
    headingSize: "text-[calc(clamp(2rem,5vw,3rem)*var(--invite-heading-scale,1))]",
    greeting: "text-gold",
    form: "max-w-column-2xs mx-auto",
    measure: "max-w-column-sm mx-auto",
    line: "flex justify-center text-left",
    box: "rounded-ui-lg",
  },
  panel: {
    section: "px-6 py-16 md:px-10 md:py-20",
    column: "max-w-column-4xl mx-auto",
    card: "border-border rounded-ui-lg max-w-column-xs mx-auto border px-7 py-10 md:mx-0",
    headingSize: "text-[calc(clamp(1.5rem,4vw,2rem)*var(--invite-heading-scale,1))]",
    greeting: "text-gold-ink",
    form: "",
    measure: "",
    line: "",
    box: "rounded-sm",
  },
  framed: {
    section: "px-6 py-16 md:px-10 md:py-20",
    column: "max-w-column-lg mx-auto text-center",
    card: "border-border rounded-ui-lg mx-auto border px-7 py-10 shadow-[inset_0_0_0_5px_var(--invite-section-bg),inset_0_0_0_6px_var(--color-border)] md:px-10 md:py-12",
    headingSize: "text-[calc(clamp(2rem,5vw,2.75rem)*var(--invite-heading-scale,1))]",
    greeting: "text-gold-ink",
    form: "max-w-column-2xs mx-auto",
    measure: "max-w-column-sm mx-auto",
    line: "flex justify-center text-left",
    box: "rounded-sm",
  },
} satisfies Record<LoginSectionLayout, LayoutClasses>;

const HEADING =
  "font-display leading-ui-none [font-weight:var(--invite-heading-weight,300)] [font-style:var(--invite-heading-style,normal)]";

interface LoginSectionProps {
  apiUrl: string;
  result: ClaimResult | null;
  /**
   * Called once a code has been claimed, after this panel has recorded the
   * household session hint (`noteClaimed`). The page owns what follows: the
   * result, and the unlock choreography.
   */
  onClaimed: (result: ClaimResult) => void;
  /** Absent ⇒ `band`. */
  layout?: LoginSectionLayout;
  /**
   * Which half of this section is on screen: `false` ⇒ the code form, `true` ⇒
   * the welcome banner. Absent ⇒ derived from `result`, i.e. the plain instant
   * swap, which is what a caller that doesn't choreograph the unlock wants.
   *
   * It is a separate signal from `result` because the swap is CHOREOGRAPHED: it
   * waits for the unlock sequence, which starts the welcome's rise in the same
   * task — a beat after the claim has already resolved. The form itself closes
   * at once, with no fade. This prop is the single owner of both elements'
   * `display`; the unlock sequence reports when to flip it and never writes
   * `display` itself — see the `RevealHooks` note in
   * `components/unlock-reveal.ts` for why an imperative write there would
   * desynchronise this binding permanently.
   */
  revealed?: boolean;
  welcomeRef?: (el: HTMLDivElement) => void;
  /**
   * Validated CSS-variable map for the "welcome" theme section
   * (`sectionVars(theme, "welcome")`) — which derived surface the code-entry
   * form and post-claim welcome banner sit on. The colours themselves come from
   * the palette at the document root. Empty/absent ⇒ the page ground. The
   * layout decides which element paints it: the whole band, or only the card.
   */
  themeVars?: Record<string, string>;
  /**
   * Whether the welcome surface reads light or dark (`sectionScheme(theme,
   * "welcome")`), for the Turnstile challenge, which Cloudflare draws in a
   * fixed light or dark theme. Absent ⇒ the challenge follows the device.
   */
  turnstileTheme?: ColorScheme;
  /**
   * Organiser override for the post-claim greeting line shown under the family
   * or guest name. Absent/null ⇒ the built-in default greeting.
   */
  welcomeMessage?: string | null;
  /**
   * Where the wedding's RSVP deadline stands, derived once by the page so this
   * panel, every Respond button and the RSVP sheet read one verdict.
   *
   * The state alone, not the sentence: the deadline itself is already on
   * `result`, so passing both would let the words and the treatment disagree.
   * Absent/null ⇒ no deadline copy, which is what a wedding without one gets.
   */
  rsvpDeadlineState?: RsvpDeadlineState | null;
  /**
   * Called when the household signs out — a shared device, or a code that
   * opened the wrong family's invite. By then this panel has already revoked
   * `cire_session` server-side, dropped the restore hint, reset its form and
   * cleared what the unlock animation left on it. The page resets its own
   * state here (`result`, `revealed`), so the form is displayed again by the
   * time this panel moves focus to it.
   *
   * Absent ⇒ no control is rendered, since without a handler nothing would
   * swap the view back.
   */
  onSignOut?: () => void;
  /**
   * Apply a plus-one change to the page's claim result. The panel's plus-one
   * prompt names, renames and removes the household's guests through the API
   * and hands each change here as an update, so the Respond dialog and the
   * cards read it from the page's one copy.
   *
   * Absent ⇒ no prompt, since nothing would carry its changes to the page.
   */
  onPlusOneChange?: (update: (result: ClaimResult) => ClaimResult) => void;
  /**
   * Apply a household-member change to the page's claim result: a member
   * chosen ("Who are you?"), cleared ("Not you?"), or linked to a musubi
   * account. The RSVP sheet reads the member from the page's one copy.
   *
   * Absent ⇒ no member step and no account link, since nothing would carry
   * their changes to the page.
   */
  onMemberChange?: (update: (result: ClaimResult) => ClaimResult) => void;
}

const DEFAULT_WELCOME_MESSAGE = "We are delighted to invite you to celebrate with us.";

/**
 * The claim and welcome panel, shared by every design pack: the code entry
 * before a claim, and after it the greeting and the household's controls —
 * account linking and sign-out. A pack chooses a `layout` and passes its data;
 * it draws none of this markup itself.
 */
export function LoginSection(props: LoginSectionProps) {
  const layout = () => LAYOUTS[props.layout ?? "band"];

  const claimErrorId = createUniqueId();
  const claim = createClaimCode({
    apiUrl: props.apiUrl,
    result: () => props.result,
    onClaimed: (result) => {
      props.onClaimed(result);
      noteClaimed(
        props.onPlusOneChange !== undefined && result.preview !== true && hasPlusOneToOffer(result),
      );
    },
  });

  createEffect(
    () => claim.loading(),
    (loading) => {
      if (loading) warmHouseholdControls(true);
    },
  );
  onSettled(() => {
    if (hasClaimedHint()) warmHouseholdControls(hasPlusOneHint());
  });

  const showWelcome = () => props.revealed ?? props.result !== null;

  const members = () => props.result?.members ?? [];
  const accountLink = () =>
    props.result && !props.result.preview ? readAccountLink(props.result.accountLink) : null;
  const memberStep = () => props.onMemberChange !== undefined && hasMemberStep(props.result);
  const chosen = () => chosenMember(props.result);
  const [choosing, setChoosing] = createSignal(false);
  const [memberError, setMemberError] = createSignal<string | null>(null);

  function updateResult(update: (result: ClaimResult) => ClaimResult) {
    props.onMemberChange?.(update);
  }

  async function choose(guestId: string): Promise<"linked" | "unlinked" | "failed"> {
    const answer = await chooseMember(props.apiUrl, guestId);
    if (answer === null) return "failed";
    updateResult((result) => withChosenMember(result, guestId, answer.accountLink, answer.mail));
    const link = readAccountLink(answer.accountLink);
    return link?.linkedGuestIds.includes(guestId) ? "linked" : "unlinked";
  }

  async function pickMember(guestId: string) {
    setMemberError(null);
    setChoosing(true);
    const chose = await choose(guestId);
    setChoosing(false);
    if (chose === "failed") setMemberError("Couldn't save that. Please try again.");
  }

  const [clearing, setClearing] = createSignal(false);
  const [notYouError, setNotYouError] = createSignal<string | null>(null);

  let whoAreYou: HTMLLegendElement | undefined;

  async function handleNotYou(quiet: boolean) {
    if (clearing()) return;
    setNotYouError(null);
    setClearing(true);
    const done = await notYou(props.apiUrl);
    setClearing(false);
    if (!done) {
      setNotYouError("Couldn't sign you out. Please try again.");
      return;
    }
    updateResult(withoutMember);
    queueMicrotask(() => moveFocus(whoAreYou, quiet));
  }

  function setLinked(guestId: string, linked: boolean, delivery: MailDelivery | null) {
    updateResult((held) => {
      const result =
        chosenMember(held)?.guestId === guestId
          ? withMemberMail(held, { email: readMemberMail(held).email, delivery })
          : held;
      const link = readAccountLink(result.accountLink);
      if (!link) return result;
      const others = link.linkedGuestIds.filter((id) => id !== guestId);
      const next: AccountLinkState & { enabled: true } = {
        enabled: true,
        signedIn: link.signedIn,
        linkedGuestIds: linked ? [...others, guestId] : others,
      };
      if (link.account) next.account = { ...link.account, matchesMember: linked };
      return { ...result, accountLink: next };
    });
  }
  const openedAsReturning = createMemo<{ publicId: string; returning: boolean } | null>(
    (previous) => {
      const result = props.result;
      if (result === null) return null;
      if (previous?.publicId === result.publicId) return previous;
      return { publicId: result.publicId, returning: result.householdReplied === true };
    },
  );
  const returning = () => props.result?.preview !== true && openedAsReturning()?.returning === true;
  const repliesOwed = () => {
    const result = props.result;
    return (
      result !== null &&
      returning() &&
      props.rsvpDeadlineState !== "closed" &&
      inviteProgress(result.members, result.rsvps) === "partial"
    );
  };
  createEffect(returning, (value) => {
    setReturningHousehold(value);
  });
  onCleanup(() => setReturningHousehold(false));

  const invited = () => invitedMembers(members());
  const isIndividual = () => invited().length === 1;
  const individualName = () => {
    const m = invited()[0];
    if (!m) return "";
    return m.nickname?.trim() ? m.nickname.trim() : m.firstName;
  };
  const welcomeBackTo = (name: string) =>
    name.trim() ? `${WELCOME_BACK}, ${name.trim()}` : WELCOME_BACK;
  const familyWelcomeBack = () => {
    const familyName = props.result?.familyName?.trim() ?? "";
    return welcomeBackTo(familyName ? `the ${familyName} Family` : "");
  };

  let plusOneShownFor: string | null = null;
  const offersPlusOne = createMemo(() => {
    const result = props.result;
    if (result === null || result.preview === true) return false;
    if (hasPlusOneToOffer(result)) {
      plusOneShownFor = result.publicId;
      return true;
    }
    return plusOneShownFor === result.publicId;
  });

  const signOutLabel = () => {
    const name = isIndividual() ? individualName() : props.result?.familyName;
    return name?.trim() ? `Not ${name.trim()}? Sign out` : "Sign out";
  };

  const surface = () => ({
    ...filterThemeVars(props.themeVars),
    "background-color": "var(--invite-section-bg)",
  });

  let codeInputRef: HTMLInputElement | undefined;
  let turnstile: TurnstileControls | undefined;

  function handleSignOut() {
    const household = props.result;
    void signOut(props.apiUrl);
    if (household && !household.preview) {
      void import("@shared/rp-auth")
        .then((auth) => auth.signOut({ apiBase: props.apiUrl }))
        .catch(() => {});
    }
    claim.reset();
    turnstile?.reset();
    props.onSignOut?.();
    flush();
    codeInputRef?.focus();
  }

  const repliesOwedLine = () => (
    <Show when={repliesOwed()}>
      <p class="text-text text-ui-base leading-ui-normal mb-2 font-light">{REPLIES_OWED}</p>
    </Show>
  );

  const body = () => (
    <>
      <div style={{ display: showWelcome() ? "none" : "" }}>
        <Eyebrow class="mb-3">Your Invitation</Eyebrow>
        <h2 class={`${HEADING} text-text mb-5 ${layout().headingSize}`}>Enter your code</h2>
        <p class="text-text-muted text-ui-base leading-ui-normal mb-8 font-light">
          Enter the code from your invitation to see your events.
        </p>
        <form class={`flex flex-col gap-3 ${layout().form}`} onSubmit={claim.handleSubmit}>
          <Input
            fill="ink"
            size="touch"
            face="claim"
            class="h-13.5"
            type="text"
            ref={codeInputRef}
            aria-label="Invitation code"
            placeholder="e.g. PATEL-JOY-RK97"
            value={claim.code()}
            onInput={(e) => claim.setCode(e.currentTarget.value)}
            disabled={claim.loading()}
            maxlength={48}
            // WARNING: Chrome compiles `pattern` with the `v` flag, where an unescaped trailing `-` voids the whole pattern.
            pattern="[A-Za-z0-9\-]+"
            aria-describedby={claim.codeRefused() ? claimErrorId : undefined}
            aria-invalid={claim.codeRefused() ? "true" : undefined}
          />
          <Show when={claim.error()}>
            <div class={`my-2 ${layout().line}`}>
              <Notice id={claimErrorId} size="inline" tone="danger" alert>
                {claim.error()}
              </Notice>
            </div>
          </Show>
          <TurnstileWidget
            theme={props.turnstileTheme}
            onToken={claim.setTurnstileToken}
            controls={(handle) => (turnstile = handle)}
            class="flex justify-center"
          />
          <Button
            type="submit"
            variant="cta"
            size="lg"
            class="w-full"
            disabled={
              claim.loading() ||
              !claim.code().trim() ||
              (turnstileEnabled() && !claim.turnstileToken())
            }
          >
            {claim.loading() ? "Checking…" : "Open invitation"}
          </Button>
        </form>
      </div>

      <div ref={props.welcomeRef} style={{ display: showWelcome() ? "" : "none" }}>
        <Show when={props.result?.preview}>
          <div
            class={`mb-6 ${layout().measure}`}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and preview mode is a notice about the page, not the result of anything the guest did.
            role="status"
          >
            <Notice size="sm" tone="accent" fill="none">
              Preview mode. Every event is shown; try the RSVP, nothing you send is saved.
            </Notice>
          </div>
        </Show>
        <Show
          when={isIndividual()}
          fallback={
            <>
              <h2 class={`${HEADING} mb-3 ${layout().greeting} ${layout().headingSize}`}>
                <Show when={!returning()} fallback={familyWelcomeBack()}>
                  Welcome, the {props.result?.familyName} Family
                </Show>
              </h2>
              {repliesOwedLine()}
              <p class="text-text-muted text-ui-base leading-ui-normal mb-2 font-light">
                {props.welcomeMessage ?? DEFAULT_WELCOME_MESSAGE}
              </p>
              <p class="text-text text-ui-base leading-ui-normal mb-8 font-light">
                <For each={invited()}>
                  {(member, i) => (
                    <>
                      {i() > 0 && ", "}
                      {member.firstName}
                    </>
                  )}
                </For>
              </p>
            </>
          }
        >
          <h2 class={`${HEADING} mb-3 ${layout().greeting} ${layout().headingSize}`}>
            <Show when={!returning()} fallback={welcomeBackTo(individualName())}>
              Dear {individualName()}
            </Show>
          </h2>
          {repliesOwedLine()}
          <p class="text-text-muted text-ui-base leading-ui-normal mb-8 font-light">
            {props.welcomeMessage ?? DEFAULT_WELCOME_MESSAGE}
          </p>
        </Show>
        <RsvpDeadlineNotice
          deadline={props.result?.rsvpDeadline}
          state={props.rsvpDeadlineState ?? null}
          variant="panel"
          class={`mb-8 ${layout().measure}`}
        />

        <Show when={props.onPlusOneChange && offersPlusOne() ? props.onPlusOneChange : null}>
          {(onChange) => (
            <Loading fallback={null}>
              <PlusOnePrompt
                apiUrl={props.apiUrl}
                members={members()}
                rsvps={props.result?.rsvps ?? []}
                answers={props.result?.answers}
                closed={props.rsvpDeadlineState === "closed"}
                onChange={onChange()}
                class={`mb-8 ${layout().measure} ${layout().box}`}
              />
            </Loading>
          )}
        </Show>
        <Show when={memberStep()}>
          <Show
            when={chosen()}
            fallback={
              <fieldset class={`mb-8 border-0 p-0 ${layout().measure}`}>
                <legend
                  ref={(el) => (whoAreYou = el)}
                  tabindex={-1}
                  class="font-display text-gold-ink text-ui-lg leading-ui-tight mx-auto mb-3 font-light italic"
                >
                  Who are you?
                </legend>
                <div class="flex flex-wrap justify-center gap-2">
                  <For each={invited()}>
                    {(m) => (
                      <Button
                        variant="subtle"
                        type="button"
                        disabled={choosing()}
                        onClick={() => void pickMember(m.guestId)}
                      >
                        {m.firstName}
                      </Button>
                    )}
                  </For>
                </div>
                <Show when={memberError()}>
                  <div class={`mt-3 ${layout().line}`}>
                    <Notice size="inline" tone="danger" alert>
                      {memberError()}
                    </Notice>
                  </div>
                </Show>
              </fieldset>
            }
          >
            {(m) => (
              <div class={`mb-6 ${layout().measure}`}>
                <p class="text-text text-ui-sm font-light">
                  Answering as {m().firstName}
                  <Show when={invited().length >= 2 || accountLink()?.signedIn}>
                    {" · "}
                    <Button
                      variant="touchLink"
                      type="button"
                      disabled={clearing()}
                      onClick={(e) => void handleNotYou(pressedByPointer(e))}
                    >
                      Not you?
                    </Button>
                  </Show>
                </p>
                <Show when={notYouError()}>
                  <div class={`mt-2 ${layout().line}`}>
                    <Notice size="inline" tone="danger" alert>
                      {notYouError()}
                    </Notice>
                  </div>
                </Show>
              </div>
            )}
          </Show>
        </Show>
        <Reveal pace="slow" when={memberStep() && chosen() !== null}>
          <Show when={memberStep() && !props.result?.preview ? chosen() : null} keyed>
            {(m) => {
              const offered =
                props.rsvpDeadlineState !== "closed" || readMemberMail(props.result).email !== null;
              return (
                <Show when={offered}>
                  <Loading fallback={null}>
                    <GuestEmailBox
                      apiUrl={props.apiUrl}
                      member={m}
                      mail={readMemberMail(props.result)}
                      closed={props.rsvpDeadlineState === "closed"}
                      onChange={(mail) => updateResult((result) => withMemberMail(result, mail))}
                      onMemberRequired={() =>
                        updateResult((result) => ({ ...result, member: null }))
                      }
                      class={`mb-8 ${layout().measure} ${layout().box}`}
                    />
                  </Loading>
                </Show>
              );
            }}
          </Show>
          <Show when={memberStep() && accountLink() ? accountLink() : null}>
            {(state) => (
              <Show when={chosen()}>
                {(m) => (
                  <Loading fallback={null}>
                    <PulseAccountLink
                      apiUrl={props.apiUrl}
                      member={m()}
                      state={state()}
                      delivery={readMemberMail(props.result).delivery}
                      onLinked={(id) => setLinked(id, true, "account")}
                      onUnlinked={(id, delivery) => setLinked(id, false, delivery)}
                      onChoose={choose}
                      onNotYou={(quiet) => void handleNotYou(quiet)}
                      class={`mb-8 ${layout().measure} ${layout().box}`}
                    />
                  </Loading>
                )}
              </Show>
            )}
          </Show>
        </Reveal>
        <Show when={props.onSignOut}>
          <Button variant="touchLink" type="button" onClick={handleSignOut}>
            {signOutLabel()}
          </Button>
        </Show>
      </div>
    </>
  );

  return (
    <section class={layout().section} style={layout().card === null ? surface() : undefined}>
      <div class={layout().column}>
        <Show when={layout().card} fallback={body()}>
          {(card) => (
            <div class={card()} style={surface()}>
              {body()}
            </div>
          )}
        </Show>
      </div>
    </section>
  );
}
