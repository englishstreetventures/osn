import Eyebrow from "@cire/ui/eyebrow";
import { Toaster } from "@shared/toast";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  lazy,
  Loading,
  onSettled,
  Show,
} from "solid-js";

import { awaitEventCards } from "../../components/await-event-cards";
import {
  createInviteSync,
  createSessionRestore,
  questionsOf,
} from "../../components/claim-session";
import { createRsvpDeadlineState } from "../../components/createRsvpDeadlineState";
import { createRsvpSavedStatus } from "../../components/createRsvpSavedStatus";
import type { EventPanel } from "../../components/EventSheet";
import { faqEntries } from "../../components/faq-entries";
import { chosenMember, memberRequired } from "../../components/household-member";
import { faqState } from "../../components/invite-emptiness";
import {
  createInviteRetry,
  type DetailsCopy,
  type InviteCustomisationResponse,
} from "../../components/invite-retry";
import {
  applyPaletteToRoot,
  filterThemeVars,
  type InviteTheme,
  sectionScheme,
  sectionVars,
} from "../../components/invite-theme";
import { InviteClosing } from "../../components/InviteClosing";
import { LoginSection } from "../../components/LoginSection";
import { prefetchOnIdle } from "../../components/prefetch-idle";
import { formatDeadlineDay, RSVP_NOTICE_ID } from "../../components/rsvp-deadline";
import { hasAnyHouseholdReply, hasHouseholdResponded } from "../../components/rsvp-responded";
import { RsvpDeadlineNotice } from "../../components/RsvpDeadlineNotice";
import { RsvpSavedStatus } from "../../components/RsvpSavedStatus";
import type { ClaimResult, EventSummary } from "../../components/types";
import { Z_CLASS } from "../../lib/z-index";
import { LOGIN_PANEL } from "./login-panel";

const EventSheet = lazy(() =>
  import("../../components/EventSheet").then((m) => ({ default: m.EventSheet })),
);
const EventCard = lazy(() =>
  import("../../components/EventCard").then((m) => ({ default: m.EventCard })),
);
const FaqSection = lazy(() => import("./FaqSection").then((m) => ({ default: m.FaqSection })));

interface LiveInvite {
  theme: InviteTheme | null;
  details: DetailsCopy | null;
  welcomeMessage: string | null;
}

const DEFAULT_DETAILS_EYEBROW = "Celebrate With Us";
const DEFAULT_DETAILS_HEADING = "Your Events";

interface InvitePageProps {
  apiUrl: string;
  /**
   * The wedding slug. Scopes the session restore and, with `inviteMissing`, the
   * browser-side retry of the invite. Absent ⇒ neither request runs, which keeps
   * no-slug callers (e.g. unit tests) deterministic.
   */
  slug?: string;
  /**
   * True when the `[slug]` route's own fetch of the invite failed, so `theme`,
   * `details` and `welcomeMessage` are built-in defaults rather than the
   * wedding's. Only then does the island fetch the invite, from the browser,
   * after it mounts. Absent ⇒ the props are the wedding's and nothing is fetched.
   */
  inviteMissing?: boolean;
  siteUrl?: string;
  /**
   * The per-section theme, from the same per-request fetch as the hero, so the
   * events section paints with the real theme in the server-rendered HTML.
   */
  theme?: InviteTheme | null;
  /**
   * Events-section header copy, resolved server-side like `theme`. Absent/null
   * fields fall back to the built-in defaults.
   */
  details?: DetailsCopy | null;
  /**
   * Post-claim welcome greeting override, resolved server-side like `theme`.
   * Absent/null ⇒ the built-in default greeting.
   */
  welcomeMessage?: string | null;
}

export default function InvitePage(props: InvitePageProps) {
  const [claimResult, setClaimResult] = createSignal<ClaimResult | null>(null);
  const [sheet, setSheet] = createSignal<{ event: EventSummary; panel: EventPanel } | null>(null);
  const [justRespondedEventId, setJustRespondedEventId] = createSignal<string | null>(null);
  const [restoredSession, setRestoredSession] = createSignal(false);
  const [revealed, setRevealed] = createSignal(false);

  onSettled(() => {
    const cancels = [
      prefetchOnIdle(() => import("./UnlockReveal.motion")),
      prefetchOnIdle(() => EventSheet.preload()),
      prefetchOnIdle(() => EventCard.preload()),
    ];
    return () => cancels.forEach((cancel) => cancel());
  });

  createSessionRestore({
    apiUrl: props.apiUrl,
    slug: props.slug,
    result: claimResult,
    onRestored: (result) => {
      setRestoredSession(true);
      setRevealed(true);
      setClaimResult(result);
    },
  });

  const invite = createInviteSync({
    apiUrl: props.apiUrl,
    slug: props.slug,
    result: claimResult,
    onRead: setClaimResult,
  });

  const savedStatus = createRsvpSavedStatus({ sheet, household: claimResult });

  const siteUrl = () =>
    props.siteUrl ?? (typeof window !== "undefined" ? window.location.origin : "");

  const propInvite = (): LiveInvite => ({
    theme: props.theme ?? null,
    details: props.details ?? null,
    welcomeMessage: props.welcomeMessage ?? null,
  });
  const liveInvite = createInviteRetry<InviteCustomisationResponse, LiveInvite>({
    apiUrl: () => props.apiUrl,
    slug: () => (props.inviteMissing ? props.slug : undefined),
    fallback: propInvite,
    select: (body) => ({
      theme: body.theme ?? null,
      details: body.details ?? null,
      welcomeMessage: body.welcome?.message ?? null,
    }),
  });

  const detailsVars = createMemo(() => sectionVars(liveInvite().theme, "details"));
  const welcomeVars = createMemo(() => sectionVars(liveInvite().theme, "welcome"));
  const welcomeScheme = createMemo(() => sectionScheme(liveInvite().theme, "welcome"));

  createEffect(
    () => liveInvite().theme,
    (theme) => {
      applyPaletteToRoot(theme);
    },
  );

  const detailsEyebrow = () => liveInvite().details?.eyebrow ?? DEFAULT_DETAILS_EYEBROW;
  const detailsHeading = () => liveInvite().details?.heading ?? DEFAULT_DETAILS_HEADING;

  const rsvpDeadline = createMemo(() => claimResult()?.rsvpDeadline ?? null);
  const rsvpState = createRsvpDeadlineState(rsvpDeadline);
  const rsvpClosed = () => rsvpState() === "closed";

  const respondedEventIds = createMemo(() => {
    const data = claimResult();
    if (!data) return new Set<string>();
    return new Set(
      data.events
        .filter((e) => hasHouseholdResponded(e, data.members, data.rsvps))
        .map((e) => e.id),
    );
  });
  const repliedEventIds = createMemo(() => {
    const data = claimResult();
    if (!data) return new Set<string>();
    return new Set(
      data.events.filter((e) => hasAnyHouseholdReply(e, data.members, data.rsvps)).map((e) => e.id),
    );
  });

  let welcomeRef: HTMLDivElement;
  let eventsSectionRef!: HTMLElement;

  async function handleClaimed(result: ClaimResult) {
    setClaimResult(result);

    const cardsReady = EventCard.preload().then(() => undefined);
    void cardsReady.catch(() => {});

    await new Promise((r) => setTimeout(r, 0));

    try {
      if (welcomeRef && eventsSectionRef) {
        const { unlockRevealSequence } = await import("./UnlockReveal.motion");
        await unlockRevealSequence(welcomeRef, eventsSectionRef, {
          onFormHidden: () => {
            setRevealed(true);
            flush();
          },
          waitForEvents: () =>
            awaitEventCards(
              () => cardsReady,
              () => eventsSectionRef,
            ),
        });
      } else if (eventsSectionRef) {
        eventsSectionRef.style.opacity = "1";
      }
    } catch {
      if (eventsSectionRef) eventsSectionRef.style.opacity = "1";
    } finally {
      if (claimResult()) setRevealed(true);
    }
  }

  function handlePlusOneChange(update: (result: ClaimResult) => ClaimResult) {
    const current = claimResult();
    if (current) setClaimResult(update(current));
  }

  function handleSignOut() {
    setRevealed(false);
    setRestoredSession(false);
    setClaimResult(null);
  }

  return (
    <>
      <LoginSection
        layout={LOGIN_PANEL}
        apiUrl={props.apiUrl}
        result={claimResult()}
        revealed={revealed()}
        onClaimed={handleClaimed}
        welcomeRef={(el) => (welcomeRef = el)}
        themeVars={welcomeVars()}
        turnstileTheme={welcomeScheme()}
        welcomeMessage={liveInvite().welcomeMessage}
        rsvpDeadlineState={rsvpState()}
        onSignOut={handleSignOut}
        onPlusOneChange={handlePlusOneChange}
        onMemberChange={handlePlusOneChange}
      />

      <Show when={claimResult()}>
        {(data) => (
          <section
            ref={eventsSectionRef}
            class={[
              "border-border border-y px-6 py-16 max-[20rem]:px-4 md:px-10 md:py-20",
              { "opacity-0": !restoredSession() },
            ]}
            style={{
              ...filterThemeVars(detailsVars()),
              "background-color": "var(--invite-section-bg)",
            }}
          >
            <div class="max-w-column-4xl mx-auto">
              <div data-testid="events-column" class="max-w-column-2xl text-left">
                <Eyebrow class="mb-3">{detailsEyebrow()}</Eyebrow>
                <h2 class="font-display text-text leading-ui-none mb-5 text-[calc(min(clamp(1.75rem,4vw,2.5rem),15vw)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] [font-style:var(--invite-heading-style,normal)]">
                  {detailsHeading()}
                </h2>
                <hr class="border-border mb-10 h-0 w-full border-t" aria-hidden="true" />
                <RsvpDeadlineNotice
                  deadline={rsvpDeadline()}
                  state={rsvpState()}
                  variant="notice"
                  announce
                  id={RSVP_NOTICE_ID}
                  class="mb-3 text-center"
                />
                <div class="flex flex-col gap-5">
                  <Loading fallback={null}>
                    <For each={data().events}>
                      {(event) => (
                        <div data-event-card>
                          <EventCard
                            event={event}
                            apiUrl={props.apiUrl}
                            orientation="norm"
                            rsvpClosed={rsvpClosed()}
                            rsvpClosedNoticeId={RSVP_NOTICE_ID}
                            responded={respondedEventIds().has(event.id)}
                            replied={repliedEventIds().has(event.id)}
                            justResponded={justRespondedEventId() === event.id}
                            covered={sheet()?.event.id === event.id}
                            onCelebrated={() => setJustRespondedEventId(null)}
                            onRespond={(e) => setSheet({ event: e, panel: "rsvp" })}
                            onDetails={(e) => setSheet({ event: e, panel: "details" })}
                          />
                        </div>
                      )}
                    </For>
                  </Loading>
                </div>
              </div>
            </div>
          </section>
        )}
      </Show>

      <Show when={claimResult()}>
        {(data) => {
          const faq = createMemo(() => data().faq);
          const entries = createMemo(() => faqEntries(faq()?.entries));
          return (
            <Show when={faqState(faq()?.visible, entries()) === "shown"}>
              <Loading fallback={null}>
                <FaqSection entries={entries()} themeVars={filterThemeVars(detailsVars())} />
              </Loading>
            </Show>
          );
        }}
      </Show>

      <Show when={claimResult()}>
        {(data) => (
          <InviteClosing
            apiUrl={props.apiUrl}
            bandCap="column-2xl"
            visible={data().closing?.visible}
            message={data().closing?.message}
            imageUrl={data().closing?.imageUrl}
            imageCrop={data().closing?.imageCrop}
            themeVars={filterThemeVars(welcomeVars())}
          />
        )}
      </Show>

      <Show when={sheet()} keyed>
        {(open) => (
          <Loading fallback={null}>
            <EventSheet
              event={open.event}
              panel={open.panel}
              siteUrl={siteUrl()}
              members={claimResult()!.members}
              existingRsvps={claimResult()!.rsvps}
              questions={questionsOf(claimResult()!, open.event).questions}
              answers={claimResult()!.answers}
              apiUrl={props.apiUrl}
              preview={claimResult()!.preview}
              closed={rsvpClosed()}
              replied={repliedEventIds().has(open.event.id)}
              closedOn={rsvpDeadline() ? formatDeadlineDay(rsvpDeadline()!) : undefined}
              themeVars={detailsVars()}
              onClose={() => setSheet(null)}
              onSaved={savedStatus.announce}
              isShowing={invite.isShowing}
              onSubmitted={invite.takeSaved}
              onReread={invite.reread}
              takeTurn={invite.takeTurn}
              onConfirmed={() => setJustRespondedEventId(open.event.id)}
              memberRequired={memberRequired(claimResult())}
              answeringAs={chosenMember(claimResult())?.guestId ?? null}
              onMemberRequired={() => {
                const current = claimResult();
                if (current) setClaimResult({ ...current, member: null });
              }}
            />
          </Loading>
        )}
      </Show>
      <RsvpSavedStatus words={savedStatus.words()} />
      <Toaster
        position="top-center"
        topLayer
        class={Z_CLASS.TOAST}
        style={{ top: "env(safe-area-inset-top)" }}
      />
    </>
  );
}
