import Button, { proseLinkClass } from "@cire/ui/button";
import { Modal } from "@shared/ui/ui/modal";
import { createSignal, createUniqueId, onCleanup, onSettled, Show } from "solid-js";

import {
  acceptAllConsent,
  claimConsentDialogHost,
  consentPreferencesOpen,
  hydrateConsent,
  needsConsentDecision,
  openConsentPreferences,
  refreshConsentFromDocument,
  rejectAllConsent,
  stopVisitCountIfRefusedElsewhere,
} from "../../lib/consent/store";
import { Z_CLASS } from "../../lib/z-index";
import { ConsentPreferences } from "./ConsentPreferences";
import { VisitCount } from "./VisitCount";

interface ConsentBannerProps {
  /**
   * The form the first-layer prompt takes. `"dialog"` (the default) is a
   * modal the guest must answer, so nothing is left over the page once they
   * have. `"banner"` is a bar along the bottom of the screen that leaves the
   * page readable: the legal pages pass it, because the prompt links to them
   * and a modal there would stand between the guest and the notice they came
   * to read before deciding.
   */
  prompt?: "dialog" | "banner";
  /**
   * Pass `false` where the address is whatever the visitor typed, as on the
   * not-found page: it may be a claim code, and the visit count reports
   * addresses. Defaults to `true`.
   */
  countVisits?: boolean;
}

/**
 * The site-wide consent surface: the first-layer prompt, the preferences
 * dialog it opens, and the visit count, which the prompt and the dialog
 * govern. Mounted once per document shell (each design's `Document.astro`, the
 * gift registry, the 404 page, and the legal layout) as a `client:idle` island,
 * so it costs the invite's first paint nothing.
 *
 * ## Two forms of one prompt
 *
 * On the invite's pages the prompt is a modal dialog at every width, and the
 * guest answers it before the page is theirs: Escape, the back gesture and a
 * tap outside it do nothing to it. Once answered it is gone, and nothing sits
 * over the invite's hero. On the legal pages it is a banner along the bottom
 * of the screen. Both say the same words through the same components, so
 * they cannot drift apart.
 *
 * ## Why the prompt is not shown until the cookie has been read
 *
 * `needsConsentDecision()` is false until {@link hydrateConsent} has run, so a
 * returning guest who already decided never sees the prompt flash on the way
 * to their invite. The trade is that a first-time guest sees it appear a tick
 * after paint rather than in the server-rendered HTML — acceptable, because
 * nothing third-party loads in that tick either: gates sit at the
 * required-only floor until the same hydration completes. The visit count
 * mounts after the island has, so it waits for the stored choice too.
 *
 * A page the browser brings back from its back/forward cache reads the cookie
 * again, because the guest may have answered on the page they are coming back
 * from — the privacy notice, most likely, which the prompt links to.
 *
 * A page about to be hidden or left reads the cookie as well, and only stops
 * the visit count: Cloudflare's script sends its timings then, and the guest
 * may have switched it off in another tab. The listener is added before the
 * script is, so it runs first.
 *
 * ## The prompt says what is off, and what turns it on
 *
 * Third-party content waits for the guest's yes (see
 * `cire/ui/src/consent-categories.ts`): nothing of Google's or Pinterest's loads before
 * an answer. The copy names the two companies and what they would see, says
 * the content stays off until allowed, and names the answer that allows it. The
 * visit count is the other way round, so the copy says that visits are counted
 * and names the answer that stops it.
 *
 * ## The three actions
 *
 * "Accept all", "Reject all" and "Choose", in that order, and all three drawn
 * by one component in one style: same size, same weight, same row. No answer
 * is highlighted, so refusing is exactly as easy and as visible as accepting.
 * "Choose" opens a small sheet with the three switches and Save.
 */
export function ConsentBanner(props: ConsentBannerProps) {
  onSettled(() => {
    hydrateConsent();
  });
  onSettled(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) refreshConsentFromDocument();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", stopVisitCountIfRefusedElsewhere);
    window.addEventListener("pagehide", stopVisitCountIfRefusedElsewhere);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", stopVisitCountIfRefusedElsewhere);
      window.removeEventListener("pagehide", stopVisitCountIfRefusedElsewhere);
    };
  });
  const host = claimConsentDialogHost();
  onCleanup(host.release);

  const [attempt, setAttempt] = createSignal(1);
  const [mounted, setMounted] = createSignal(false);
  onSettled(() => {
    setMounted(true);
  });
  const prompting = () => mounted() && needsConsentDecision() && !consentPreferencesOpen();
  const asBanner = () => props.prompt === "banner";

  return (
    <>
      <Show when={mounted() && props.countVisits !== false}>
        <VisitCount />
      </Show>

      <Show when={prompting() && asBanner()}>
        <BannerPanel />
      </Show>

      <Show when={prompting() && !asBanner() && attempt()} keyed>
        {(_attempt) => <PromptDialog onClosedUnanswered={() => setAttempt((n) => n + 1)} />}
      </Show>

      <Show when={consentPreferencesOpen() && host.owns()}>
        <ConsentPreferences />
      </Show>
    </>
  );
}

function BannerPanel() {
  let panel!: HTMLElement;
  onSettled(() => keepScrollPaddingFor(panel));

  return (
    <section
      ref={panel}
      aria-label="Privacy choices"
      class={`sticky bottom-0 ${Z_CLASS.CONSENT} border-border bg-bg/95 border-t px-5 py-4 backdrop-blur-sm`}
    >
      <div class="mx-auto flex max-w-3xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <PromptCopy />
        <PromptActions />
      </div>
    </section>
  );
}

function keepScrollPaddingFor(el: HTMLElement): (() => void) | undefined {
  if (typeof ResizeObserver === "undefined") return undefined;
  const root = document.documentElement;
  const observer = new ResizeObserver(() => {
    root.style.scrollPaddingBottom = `${Math.ceil(el.getBoundingClientRect().height)}px`;
  });
  observer.observe(el);
  return () => {
    observer.disconnect();
    root.style.removeProperty("scroll-padding-bottom");
  };
}

function PromptDialog(props: { onClosedUnanswered: () => void }) {
  const titleId = createUniqueId();
  const copyId = createUniqueId();

  return (
    <Modal
      open
      onClose={props.onClosedUnanswered}
      dismissable={false}
      closedby="none"
      onCancel={(event) => event.preventDefault()}
      labelledBy={titleId}
      aria-describedby={copyId}
      presentation="sheet"
      class="max-w-lg"
    >
      <h2
        id={titleId}
        tabindex="-1"
        autofocus
        class="font-display text-text text-ui-lg leading-ui-tight font-light focus:outline-none"
      >
        Privacy choices
      </h2>
      <div class="mt-2">
        <PromptCopy id={copyId} />
      </div>
      <div class="mt-5">
        <PromptActions />
      </div>
    </Modal>
  );
}

function PromptCopy(props: { id?: string }) {
  return (
    <p id={props.id} class="font-body text-text-muted text-ui-sm leading-ui-normal">
      We use a little storage to keep you signed in to your invite. Some parts — the venue map and
      the Pinterest moodboard — load from Google and Pinterest, who can see your IP address and
      browser, so they stay off until you allow them. “Accept all” turns them on. We count visits
      with Cloudflare Web Analytics unless you switch it off, which “Reject all” does. You can
      change this any time from the footer.{" "}
      <a href="/privacy/" class={proseLinkClass()}>
        Privacy notice
      </a>
      {" · "}
      <a href="/terms/" class={proseLinkClass()}>
        Terms
      </a>
    </p>
  );
}

function PromptActions() {
  return (
    <div class="flex shrink-0 flex-wrap gap-2">
      <BannerButton onClick={acceptAllConsent}>Accept all</BannerButton>
      <BannerButton onClick={rejectAllConsent}>Reject all</BannerButton>
      <BannerButton onClick={openConsentPreferences}>Choose</BannerButton>
    </div>
  );
}

function BannerButton(props: { onClick: () => void; children: string }) {
  return (
    <Button variant="cta" size="sm" onClick={props.onClick}>
      {props.children}
    </Button>
  );
}

/**
 * The standing "change your mind" entry point, for the site footer and the
 * privacy page. Withdrawing consent has to be as easy as giving it, which means
 * a permanent, findable control — not a banner that only ever appears once,
 * before the guest has any idea what they are agreeing to.
 */
export function ConsentPreferencesLink(props: { label?: string; class?: string }) {
  onSettled(() => {
    hydrateConsent();
  });
  const host = claimConsentDialogHost();
  onCleanup(host.release);

  return (
    <>
      <button
        type="button"
        onClick={openConsentPreferences}
        class={props.class ?? "font-body text-inherit underline-offset-2 hover:underline"}
      >
        {props.label ?? "Privacy choices"}
      </button>
      <Show when={consentPreferencesOpen() && host.owns()}>
        <ConsentPreferences />
      </Show>
    </>
  );
}
