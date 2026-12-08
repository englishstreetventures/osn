import Eyebrow from "@cire/ui/eyebrow";
import { Toaster } from "@shared/toast";
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";

import { awaitEventCards } from "../../components/await-event-cards";
import { createSessionRestore } from "../../components/claim-session";
import { createRsvpDeadlineState } from "../../components/createRsvpDeadlineState";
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
import type { ClaimResult, EventSummary, RsvpSummary } from "../../components/types";
import { Z_CLASS } from "../../lib/z-index";

// Post-claim UI, split out of the page's initial chunk. Nothing here
// renders before the guest claims their code — every one of these sits inside a
// `Show` below — yet a static import collected them into the page's initial
// shared chunk, where they were ~44% of its gzipped bytes: downloaded and
// parsed while the guest is still looking at the hero, competing with the
// preloaded hero image (the LCP element) on exactly the phones that made this a
// bug. `lazy` moves them to their own chunk, and `onSettled` warms that chunk at
// idle (see the prefetch below) so the split never costs the guest a wait at
// the moment the event sheet opens.
//
// `.then` adapters because `lazy` wants a default export and these are all
// named. Declared at module scope, not inside the component, so the promise —
// and therefore the chunk — is shared across every render.
const EventSheet = lazy(() =>
  import("../../components/EventSheet").then((m) => ({ default: m.EventSheet })),
);
const EventCard = lazy(() =>
  import("../../components/EventCard").then((m) => ({ default: m.EventCard })),
);
// The FAQ section, split out the same way — and deliberately NOT warmed at
// idle: most invites have no FAQ, and one that does asks for this chunk only
// once the claim has said there is something to show.
const FaqSection = lazy(() => import("./FaqSection").then((m) => ({ default: m.FaqSection })));

/** The slice of the invite customisation this island renders. */
interface LiveInvite {
  theme: InviteTheme | null;
  details: DetailsCopy | null;
  welcomeMessage: string | null;
}

// Built-in default copy, used when the organiser hasn't overridden it — the
// pre-customisation hardcoded strings, so an un-customised invite is unchanged.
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
  // The event whose sheet is open, and the panel it opened on: the one whose
  // button the guest pressed. Cleared on every close, so each open starts on
  // the pressed button's panel and nothing from an earlier visit carries over.
  const [sheet, setSheet] = createSignal<{ event: EventSummary; panel: EventPanel } | null>(null);
  // Which event's Respond button should play the recorded-reply confirmation
  // right now (see `EventCard`'s `justResponded`/`onCelebrated` and
  // `rsvp-responded.ts`). Reset to null once that card reports the
  // choreography finished, so the NEXT confirmation for the same event (an
  // edited, re-submitted reply) is a fresh false→true transition rather than
  // a no-op.
  const [justRespondedEventId, setJustRespondedEventId] = createSignal<string | null>(null);
  // True when the invite opened from an EXISTING session rather than from a code
  // the guest just typed. It suppresses the unlock choreography — there is no
  // unlock to perform on a return visit, and a curtain-raise firing by itself on
  // page load reads as a glitch. It is also what keeps the events section off
  // `opacity-0`: that class is only safe when something is going to animate it
  // back, and on this path nothing is.
  const [restoredSession, setRestoredSession] = createSignal(false);
  // Whether the post-claim view has taken over from the code form. Deliberately
  // NOT derived from `claimResult`: the swap waits for the unlock sequence,
  // which starts the welcome's rise in the same task, so the welcome's first
  // painted frame is its rise's first frame rather than a full-opacity blink
  // while the sequence's chunk loads. This signal is the SINGLE owner of both
  // elements' `display`
  // (`LoginSection`'s `revealed` prop); the motion sequence reports the moment
  // via `onFormHidden` and never writes `display` itself, because an imperative
  // write desynchronises Solid's style binding permanently — Solid diffs against
  // the last value it wrote, so it would skip every later attempt to restore the
  // form. See `RevealHooks` in ./UnlockReveal.motion.
  const [revealed, setRevealed] = createSignal(false);

  // Warm the chunks that are otherwise fetched mid-interaction: the unlock
  // sequence (imported inside `handleClaimed`, i.e. after the claim resolves)
  // and the post-claim components split out above — those are needed the
  // instant the claim resolves, so without this the split would trade a slower
  // first paint for a slower reveal. `lazy` exposes each one's loader as `.preload()`,
  // which both fetches the chunk and primes the same cache the render reads, so
  // a warmed component renders without a suspense gap.
  // Hints only — every call site keeps its own import and its own fallback.
  onSettled(() => {
    const cancels = [
      prefetchOnIdle(() => import("./UnlockReveal.motion")),
      prefetchOnIdle(() => EventSheet.preload()),
      prefetchOnIdle(() => EventCard.preload()),
    ];
    return () => cancels.forEach((cancel) => cancel());
  });

  // Returning guests: re-open the invite from the 30-day household session
  // instead of asking for the code again.
  createSessionRestore({
    apiUrl: props.apiUrl,
    slug: props.slug,
    result: claimResult,
    onRestored: (result) =>
      // Order matters — `restoredSession` must be true before the events
      // section first renders, or it paints at `opacity-0` with nothing queued
      // to reveal it. `revealed` goes with it for the same reason: a restore
      // runs no choreography, so nothing would ever flip it, and the code form
      // would sit on top of the household's own invite.
      //
      // `batch` so the three commit as one. Solid runs style bindings
      // synchronously on write, so unbatched there is a window — one statement
      // wide today — where `revealed` is true and `claimResult` is still null:
      // the form hidden, the welcome banner rendering from nothing. Nothing
      // paints in it now, but it is the state that hides the only door into the
      // invite committed ahead of the result that justifies hiding it, and any
      // later `await` or transition between these lines would open it for real.
      batch(() => {
        setRestoredSession(true);
        setRevealed(true);
        setClaimResult(result);
      }),
  });

  const siteUrl = () =>
    props.siteUrl ?? (typeof window !== "undefined" ? window.location.origin : "");

  // The route's payload, as props. Only when the route had none
  // (`inviteMissing`) does the island retry the fetch from the browser, and a
  // failed retry leaves the defaults painted.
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

  // Which derived surface each section sits on. The COLOURS themselves come
  // from the palette applied at the document root, so every descendant — event
  // cards, buttons, hover/focus states, modal contents — already resolves the
  // organiser's scheme; a section only chooses its background.
  // Memoised: each map has several consumers (section wrapper + the event sheet),
  // so compute once per theme change and share a stable object identity.
  const detailsVars = createMemo(() => sectionVars(liveInvite().theme, "details"));
  const welcomeVars = createMemo(() => sectionVars(liveInvite().theme, "welcome"));
  // Light or dark, for the claim form's Turnstile challenge, which takes only
  // a fixed theme: the welcome surface's, never the device's.
  const welcomeScheme = createMemo(() => sectionScheme(liveInvite().theme, "welcome"));

  // Repaint the root palette when the theme changes. Harmless duplicate of
  // InviteHeader's effect on a full invite page (both islands see the same
  // payload); load-bearing on a page where the hero is hidden, since then this
  // island is the only one whose retry can bring a theme in.
  createEffect(() => applyPaletteToRoot(liveInvite().theme));

  // Organiser copy overrides with the built-in defaults as fallback.
  const detailsEyebrow = () => liveInvite().details?.eyebrow ?? DEFAULT_DETAILS_EYEBROW;
  const detailsHeading = () => liveInvite().details?.heading ?? DEFAULT_DETAILS_HEADING;

  // The RSVP deadline arrives with the claim (it is household-facing, like the
  // events beside it). One verdict drives four surfaces — the claim panel's
  // date line, the notice on top of the cards, every card's Respond button and
  // the RSVP sheet — and it re-derives itself as the deadline draws near and
  // then passes while the invite is open.
  // Memoised, not a plain accessor: `setClaimResult({ ...current, rsvps })`
  // after every RSVP save changes the signal while the spread keeps
  // `rsvpDeadline` at the SAME object reference, so a plain accessor would
  // re-run the whole chain each save — re-scheduling the deadline timer and
  // rebuilding date formatters for an unchanged value. The memo's default
  // `===` equality stops that at the memo, notifying once (null → the object).
  const rsvpDeadline = createMemo(() => claimResult()?.rsvpDeadline ?? null);
  const rsvpState = createRsvpDeadlineState(rsvpDeadline);
  const rsvpClosed = () => rsvpState() === "closed";

  // The permanent green tick on Respond: which events this household already
  // has an RSVP on file for. Recomputed whenever `onSubmitted` writes fresh
  // rows back into `claimResult`.
  const respondedEventIds = createMemo(() => {
    const data = claimResult();
    if (!data) return new Set<string>();
    return new Set(
      data.events
        .filter((e) => hasHouseholdResponded(e, data.members, data.rsvps))
        .map((e) => e.id),
    );
  });
  // Which events have ANY reply from this household on file — what keeps a
  // card's button, as "RSVP given", once RSVPs close. A superset of the above.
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

    // Start the post-claim chunk NOW, not when the reveal reaches its events
    // step. `onSettled` warms it at idle, but the whole reason this wait exists is
    // the guest whose phone never ran that idle callback — and for them the
    // sequence would not ask for the chunk until its events step, spending the
    // reveal's chunk load and the layout beat before the request was even sent.
    // `awaitEventCards` then joins a fetch already in flight.
    const cardsReady = EventCard.preload().then(() => undefined);
    // A failed chunk is handled where it matters, in `awaitEventCards` — but
    // that handler attaches a beat later, so mark the rejection handled here to
    // keep an offline guest from tripping an unhandled-rejection report.
    void cardsReady.catch(() => {});

    // Wait a tick so SolidJS renders the events section into the DOM
    await new Promise((r) => setTimeout(r, 0));

    try {
      if (welcomeRef && eventsSectionRef) {
        const { unlockRevealSequence } = await import("./UnlockReveal.motion");
        await unlockRevealSequence(welcomeRef, eventsSectionRef, {
          onFormHidden: () => setRevealed(true),
          // The cards come from a `lazy` component, so on a cold cache their
          // chunk can still be in flight here. The sequence awaits this
          // alongside its own layout beat, and the wait caps itself, so the
          // entrance animates real cards instead of an empty section — and
          // never stalls.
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
      // The motion chunk failed to load (offline mid-session, stale deploy) —
      // reveal without the animation; the invite must never stay hidden.
      if (eventsSectionRef) eventsSectionRef.style.opacity = "1";
    } finally {
      // The swap completes even when the choreography did not. A failed chunk,
      // a missing ref or a throw mid-sequence must never leave the code form
      // sitting on top of an invite this guest has already claimed. Idempotent —
      // the happy path has normally set it already, from `onFormHidden`.
      //
      // Conditional on the claim still being current. `onFormHidden` fires
      // first and the sequence then runs on through the beat and the events'
      // step, so the sign-out control is already on screen and clickable while
      // this await is still pending. An unconditional write
      // here would land AFTER that reset and re-hide the form with
      // `claimResult` back at null — the welcome banner rendering from
      // nothing, and no in-page way back, since nothing else writes
      // `revealed`. Guarding on the claim keeps the failed-choreography
      // guarantee while letting the later reset win.
      if (claimResult()) setRevealed(true);
    }
  }

  // A plus-one named, renamed or removed in the welcome panel. The panel has
  // already made the request; this applies the change to the one claim result
  // the Respond dialog, the greeting and every card read.
  function handlePlusOneChange(update: (result: ClaimResult) => ClaimResult) {
    const current = claimResult();
    if (current) setClaimResult(update(current));
  }

  // The household signed out. `LoginSection` has already revoked the session,
  // dropped the restore hint and reset its form; this puts the page back to
  // its unclaimed state in one commit.
  function handleSignOut() {
    batch(() => {
      setRevealed(false);
      setRestoredSession(false);
      setClaimResult(null);
    });
  }

  return (
    <>
      <LoginSection
        layout="band"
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
        // The member step's changes ("Who are you?", "Not you?", a link)
        // land on the same one claim result.
        onMemberChange={handlePlusOneChange}
      />

      <Show when={claimResult()}>
        {(data) => (
          <section
            ref={eventsSectionRef}
            class={[
              "border-border border-y px-6 py-16 md:px-8 md:py-20",
              { "opacity-0": !restoredSession() },
            ]}
            // Hidden until the unlock sequence reveals it — but ONLY on the
            // code-entry path. A restored session has no reveal to wait for, so
            // starting at zero opacity there would leave the invite blank.
            // The section paints whichever derived surface its tone names; the
            // `text-gold-ink` / `font-display` / `border-border` utilities on the
            // header and on every EventCard descendant already resolve the
            // organiser's scheme from the root palette.
            style={{
              ...filterThemeVars(detailsVars()),
              "background-color": "var(--invite-section-bg)",
            }}
          >
            <div class="max-w-column-lg md:max-w-column-xl mx-auto text-center">
              <Eyebrow class="mb-3">{detailsEyebrow()}</Eyebrow>
              <h2 class="font-display text-text leading-ui-none mb-5 text-[calc(clamp(2rem,5vw,3rem)*var(--invite-heading-scale,1))] [font-weight:var(--invite-heading-weight,300)] [font-style:var(--invite-heading-style,normal)]">
                {detailsHeading()}
              </h2>
              {/* The RSVP-by line. One line governs every card — a per-card
                  repeat would be four copies of one fact — so it sits directly
                  on top of the list rather than inside the header block, and is
                  held tight to the cards (`mb-3` against the heading's `mb-5`
                  above) so it reads as their label rather than as a third line
                  of section header. Centred: it speaks for the whole list, so it
                  sits on the section's own axis rather than picking out the
                  first card.

                  This is the copy that ANNOUNCES and the one each closed
                  Respond button describes itself by, so it keeps both
                  `role="status"` and the shared id. It renders in every
                  deadline state, closed included, which is what makes that
                  `aria-describedby` resolve. The claim panel states the date
                  too, as an ordinary paragraph. */}
              <RsvpDeadlineNotice
                deadline={rsvpDeadline()}
                state={rsvpState()}
                variant="notice"
                announce
                id={RSVP_NOTICE_ID}
                class="mb-3 text-center"
              />
              <div class="flex flex-col gap-5 text-left">
                <Loading fallback={null}>
                  <For each={data().events}>
                    {(event, index) => (
                      <div data-event-card>
                        <EventCard
                          event={event}
                          apiUrl={props.apiUrl}
                          // Alternating rhythm: even rows render text-left/image-
                          // right (`norm`), odd rows flip to image-left/text-right
                          // (`alt`). Collapses to a single text column when the
                          // event has no image.
                          orientation={index() % 2 === 0 ? "norm" : "alt"}
                          rsvpClosed={rsvpClosed()}
                          rsvpClosedNoticeId={RSVP_NOTICE_ID}
                          responded={respondedEventIds().has(event.id)}
                          replied={repliedEventIds().has(event.id)}
                          justResponded={justRespondedEventId() === event.id}
                          // While this event's sheet is up it covers this button, so the
                          // card holds its mark back until the sheet is gone — otherwise
                          // the fill would sweep in behind the sheet, where nobody can
                          // see it. See `EventCard`'s `covered`.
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
          </section>
        )}
      </Show>

      {/* The FAQ, under the events and on their surface — the same block to a
          guest, in the same centred column. Its entries arrive in the claim
          response, like the events, and only there. Not `opacity-0`, for the
          reason the closing section below gives: it sits under every event card,
          off-screen while the reveal plays.

          `faq` is memoised on its own first: an RSVP save replaces
          `claimResult` with a spread that keeps `faq` at the same reference, so
          the memo stops there, and the list keeps its rows — an answer the
          guest has open stays open. */}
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

      {/* The couple's sign-off — their motif and closing note, the invite's last
          section. Its content arrives IN THE CLAIM RESPONSE, not the public
          invite payload: it is addressed to the invited household, so the API
          redacts it from `GET /api/invite/:slug`. Reading it off
          `claimResult()` is therefore both the render gate and the only place
          the data exists — the two cannot drift apart. Deliberately NOT
          `opacity-0`: the unlock choreography animates the events section, and a
          section that depends on a motion chunk to become visible is one that
          can stay invisible when that chunk fails to load. It sits below every
          event card, so it is off-screen while that plays out. */}
      <Show when={claimResult()}>
        {(data) => (
          <InviteClosing
            apiUrl={props.apiUrl}
            // This pack's events column, so the closing band settles onto the
            // same measure as the cards above it once the screen is wider than
            // the invite needs.
            bandCap="column-xl"
            visible={data().closing?.visible}
            message={data().closing?.message}
            imageUrl={data().closing?.imageUrl}
            imageCrop={data().closing?.imageCrop}
            themeVars={filterThemeVars(welcomeVars())}
          />
        )}
      </Show>

      {/* The event sheet: the details and the RSVP form as two panels of one
          dialog, opened on the panel whose button was pressed. */}
      <Show when={sheet()} keyed>
        {(open) => (
          <Loading fallback={null}>
            <EventSheet
              event={open.event}
              panel={open.panel}
              siteUrl={siteUrl()}
              members={claimResult()!.members}
              existingRsvps={claimResult()!.rsvps}
              apiUrl={props.apiUrl}
              // Host preview keeps the RSVP interactive but makes submit a no-op.
              preview={claimResult()!.preview}
              // Past the deadline the RSVP panel is a read-only view of the reply
              // already on file. A household with a reply reaches it from the
              // card's "RSVP given" or the details' "View your RSVP"; one with
              // none has no way in, unless the deadline passes with the sheet
              // already open.
              closed={rsvpClosed()}
              replied={repliedEventIds().has(open.event.id)}
              closedOn={rsvpDeadline() ? formatDeadlineDay(rsvpDeadline()!) : undefined}
              // The sheet is the events section's expanded surface — it follows
              // the "details" theme (the modal renders outside the themed
              // section wrapper, so the vars must be re-applied on its panel).
              themeVars={detailsVars()}
              onClose={() => setSheet(null)}
              onSubmitted={(updated: RsvpSummary[]) => {
                const current = claimResult();
                if (!current) return;
                setClaimResult({ ...current, rsvps: updated });
              }}
              // Fires for the preview no-op too, which never touches
              // `claimResult` — see `respondedEventIds`'s comment.
              onConfirmed={() => setJustRespondedEventId(open.event.id)}
              // Save waits until the household says who is answering.
              memberRequired={memberRequired(claimResult())}
              // The member the page shows, so the save is recorded under them.
              answeringAs={chosenMember(claimResult())?.guestId ?? null}
              // The write asked for a member the payload did not: show the
              // step ("Who are you?") from the members already on the page.
              onMemberRequired={() => {
                const current = claimResult();
                if (current) setClaimResult({ ...current, member: null });
              }}
            />
          </Loading>
        )}
      </Show>
      {/* Confirmation toasts — mounted at the PAGE ROOT, deliberately, outside
          every section: a toaster inside a section renders only when that
          section does, and host preview must get its confirmations too.
          The unlock reveal moves the events section with a `transform`,
          which makes it the containing block AND a stacking context for
          anything `position: fixed` inside it; `@shared/toast` portals its
          container to <body>, so the toast paints above the `z-100` RSVP
          sheet it fires underneath wherever this is mounted.

          `top-center`, not bottom: the toast is raised while the RSVP sheet is
          still open, and that sheet's sticky action bar owns the bottom edge. */}
      <Toaster
        position="top-center"
        // The RSVP sheet is a `showModal()` dialog, which paints in the top
        // layer — above every stacking context in the document, so no `z-index`
        // here can reach over it. The save toast fires while that sheet is
        // still open, so without this it is raised behind the reply it
        // confirms. See `ToasterProps.topLayer`.
        topLayer
        // The layer still goes on as a CLASS, for everything that is NOT in the
        // top layer — the page below it.
        // `@shared/toast` sets no `z-index` of its own, precisely so this
        // works. (`solid-toast` spread a hardcoded `z-index: 9999` onto the
        // same div's inline style, which beat any class and parked the toast
        // ABOVE the consent layers; the only override that won was
        // `containerStyle`. Two-sided bound asserted in
        // `InvitePage.browser.test.tsx`.)
        class={Z_CLASS.TOAST}
        // Below the status bar and the Dynamic Island, not under them (issue #1700).
        style={{ top: "env(safe-area-inset-top)" }}
      />
    </>
  );
}
