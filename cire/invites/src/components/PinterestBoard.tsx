import Button, { buttonClass } from "@cire/ui/button";
import { type Accessor, createSignal, createUniqueId, onCleanup, onSettled, Show } from "solid-js";

import { grantCategory, withdrawCategory } from "../lib/consent/store";
import { ConsentGate } from "./consent/ConsentGate";
import { isEmbeddablePinterestBoardUrl, isSafePinterestLinkUrl } from "./pinterest";

interface PinterestBoardProps {
  url: string;
  eventName: string;
}

type EmbedStatus = "idle" | "loading" | "rendered" | "failed";

interface PinterestEmbedProps extends PinterestBoardProps {
  status: Accessor<EmbedStatus>;
  setStatus: (status: EmbedStatus) => void;
}

let nextId = 0;
const nextAnchorId = () => `pin-board-${++nextId}`;

const EMBED_TIMEOUT_SLOW_MS = 8000;
const EMBED_TIMEOUT_FAST_MS = 6000;

function resolveEmbedTimeoutMs(): number {
  try {
    const connection = (
      navigator as Navigator & {
        connection?: { effectiveType?: string; saveData?: boolean };
      }
    ).connection;
    if (!connection) return EMBED_TIMEOUT_SLOW_MS;
    if (connection.saveData) return EMBED_TIMEOUT_SLOW_MS;
    const type = connection.effectiveType;
    if (type === "slow-2g" || type === "2g" || type === "3g") return EMBED_TIMEOUT_SLOW_MS;
    return EMBED_TIMEOUT_FAST_MS;
  } catch {
    return EMBED_TIMEOUT_SLOW_MS;
  }
}

function isEmbedTransformed(
  container: HTMLElement,
  anchor: HTMLAnchorElement | undefined,
): boolean {
  if (anchor && anchor.isConnected && !anchor.hasAttribute("data-pin-do")) return true;
  if (anchor && !anchor.isConnected) return true;
  return container.querySelector("iframe, [data-pin-internal], span[data-pin-id]") !== null;
}

/**
 * Renders a Pinterest moodboard: the consent-gated rich embed on EVERY device
 * (touch included), or, whenever no board is on screen or on its way, one
 * block that says where the board is and links out to it.
 *
 * One link to the board in every state, never two:
 *
 * | The URL, the switch, the embed | What shows |
 * |---|---|
 * | not a safe Pinterest link | nothing (and `hasPinterest` leaves the section out) |
 * | safe, not an embeddable board | the block: the board is on Pinterest, and the link |
 * | embeddable, Pinterest moodboards off | the block, the link, and "Show it here" |
 * | allowed, loading or rendered | the board (with "Loading board…" until it lands), no block, "Stop showing moodboards" |
 * | allowed, failed | the block, saying it could not load here, and the link; "Stop showing moodboards" |
 *
 * "Show it here" turns on the `pinterest` switch and nothing else — the same
 * grant the consent framework's placeholder makes — and the block says what
 * that switch covers before the guest presses it. Because the block shows for
 * a refusal, refusing costs the guest nothing they cannot get another way: the
 * moodboard stays one tap away either side of the decision. Once the switch is
 * on, "Stop showing moodboards" turns it off again from the same place.
 *
 * The block, and the button pressed in it, go when the board takes their
 * place, so "Show it here" then moves focus to this component's own wrapper,
 * which stays: the guest is left inside the sheet, on the moodboard, rather
 * than dropped to the document's `<body>` outside a modal dialog. "Stop
 * showing moodboards" does the same on its way out.
 *
 * The embed uses Pinterest's documented embed widget pattern
 * (https://developers.pinterest.com/docs/web-features/widgets/#board-widget),
 * behind the `pinterest` consent category (see `lib/consent/`).
 *
 * Why consent at all: `assets.pinterest.com/js/pinit_main.js` is a
 * third-party tracker that ships guest IP / UA / behaviour to Pinterest with no
 * SRI hash available. Loading it on mount would be a non-consensual transfer
 * under ePrivacy.
 *
 * SRI: Pinterest publishes no stable Subresource-Integrity hash for
 * pinit_main.js (the IIFE is rolled frequently and the URL is cache-busted),
 * so we can't pin it. `referrerpolicy="no-referrer"` trims the data we leak in
 * the request, and the consent gate is the compensating control for the missing
 * integrity guarantee.
 *
 * URL safety + graceful degradation: two separate gates (see `pinterest.ts`).
 * `isSafePinterestLinkUrl` (https + Pinterest-host allowlist, loose on path)
 * gates the outbound link, so the moodboard stays reachable even when the URL is
 * a `pin.it` short link or some other shape the board widget can't embed.
 * `isEmbeddablePinterestBoardUrl` (the strict `/user/board` shape) is the
 * stricter gate before the URL ever lands in the embed script or the
 * `<a data-pin-do>` anchor.
 */
export function PinterestBoard(props: PinterestBoardProps) {
  const embeddable = () => isEmbeddablePinterestBoardUrl(props.url);
  const [status, setStatus] = createSignal<EmbedStatus>("idle", { ownedWrite: true });

  let wrapper: HTMLDivElement | undefined;
  let shownAt = Number.NEGATIVE_INFINITY;
  const showHere = () => {
    shownAt = performance.now();
    grantCategory("pinterest");
    wrapper?.focus();
  };
  const stopShowing = () => {
    withdrawCategory("pinterest");
    wrapper?.focus();
  };

  return (
    <Show when={isSafePinterestLinkUrl(props.url)}>
      <div ref={wrapper} tabindex="-1">
        <Show when={embeddable()} fallback={<MoodboardBlock url={props.url} state="link-only" />}>
          <ConsentGate
            category="pinterest"
            vendor="pinterest"
            fallback={<MoodboardBlock url={props.url} state="switched-off" onShow={showHere} />}
          >
            <PinterestEmbed
              url={props.url}
              eventName={props.eventName}
              status={status}
              setStatus={setStatus}
            />
            <Show when={status() === "failed"}>
              <MoodboardBlock url={props.url} state="failed" />
            </Show>
            <SwitchOff shownAt={() => shownAt} onStop={stopShowing} />
          </ConsentGate>
        </Show>

        <div class="sr-only" aria-live="polite" aria-atomic="true">
          {status() === "failed" ? "The board could not load. Open it on Pinterest instead." : ""}
        </div>
      </div>
    </Show>
  );
}

const DOUBLE_TAP_MS = 500;

function SwitchOff(props: { shownAt: () => number; onStop: () => void }) {
  const noteId = createUniqueId();
  const withdraw = () => {
    if (performance.now() - props.shownAt() < DOUBLE_TAP_MS) return;
    props.onStop();
  };

  return (
    <div class="mt-3 flex flex-wrap items-center gap-x-4">
      <p id={noteId} class="font-body text-text-muted text-ui-xs leading-ui-normal">
        Pinterest moodboards are on in this browser. Switching them off reloads the page.
      </p>
      <Button
        variant="touchLink"
        size="sm"
        class="min-h-11"
        aria-describedby={noteId}
        onClick={withdraw}
      >
        Stop showing moodboards
      </Button>
    </div>
  );
}

type BlockState = "link-only" | "switched-off" | "failed";

const BLOCK_LEAD = {
  "link-only": "The couple's moodboard for this event is on Pinterest.",
  "switched-off": "The couple's moodboard for this event is on Pinterest.",
  failed: "The couple's moodboard couldn't load here, but it's on Pinterest.",
} as const satisfies Record<BlockState, string>;

function MoodboardBlock(props: { url: string; state: BlockState; onShow?: () => void }) {
  const noteId = createUniqueId();

  return (
    <div class="border-border rounded-sm border px-4 py-4">
      <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
        {BLOCK_LEAD[props.state]}
      </p>
      <Show when={props.onShow}>
        <p id={noteId} class="font-body text-text-muted text-ui-xs leading-ui-normal mt-1.5">
          Showing it here switches on Pinterest moodboards in this browser. They load from
          Pinterest's servers, which lets Pinterest see your IP address and browser.
        </p>
      </Show>
      <div class="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
        <a
          href={props.url}
          target="_blank"
          rel="noopener noreferrer"
          class={`${buttonClass({ variant: "touchLink", size: "md" })} min-h-11`}
        >
          Open on Pinterest
          <span aria-hidden="true">↗</span>
        </a>
        <Show when={props.onShow}>
          {(show) => (
            <Button
              variant="quiet"
              size="sm"
              class="min-h-11"
              aria-describedby={noteId}
              onClick={() => show()()}
            >
              Show it here
            </Button>
          )}
        </Show>
      </div>
    </div>
  );
}

function PinterestEmbed(props: PinterestEmbedProps) {
  const id = nextAnchorId();
  let anchorRef: HTMLAnchorElement | undefined;
  let containerRef: HTMLDivElement | undefined;

  let injectedScript: HTMLScriptElement | undefined;
  let timeoutId: number | undefined;
  let observer: MutationObserver | undefined;

  function stopWatching() {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    observer?.disconnect();
    observer = undefined;
  }

  function markEmbedRendered() {
    stopWatching();
    props.setStatus("rendered");
  }

  onSettled(() => {
    injectEmbedScript();
  });

  onCleanup(() => {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    observer?.disconnect();
    injectedScript?.remove();
    props.setStatus("idle");
  });

  function injectEmbedScript() {
    if (!isEmbeddablePinterestBoardUrl(props.url)) {
      props.setStatus("idle");
      return;
    }

    props.setStatus("loading");

    const script = document.createElement("script");
    script.async = true;
    script.defer = true;
    script.referrerPolicy = "no-referrer";
    script.src = `https://assets.pinterest.com/js/pinit_main.js?_=${id}`;
    script.addEventListener("error", () => {
      stopWatching();
      props.setStatus("failed");
    });
    document.body.appendChild(script);
    injectedScript = script;

    if (containerRef) {
      if (isEmbedTransformed(containerRef, anchorRef)) {
        markEmbedRendered();
      } else {
        observer = new MutationObserver(() => {
          if (containerRef && isEmbedTransformed(containerRef, anchorRef)) {
            markEmbedRendered();
          }
        });
        observer.observe(containerRef, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["data-pin-do", "data-pin-internal"],
        });
      }
    }

    timeoutId = window.setTimeout(() => {
      timeoutId = undefined;
      if (containerRef && isEmbedTransformed(containerRef, anchorRef)) {
        markEmbedRendered();
        return;
      }
      observer?.disconnect();
      observer = undefined;
      props.setStatus("failed");
    }, resolveEmbedTimeoutMs());
  }

  return (
    <Show when={props.status() !== "failed"}>
      <Show when={props.status() === "loading"}>
        <div
          class="font-body text-text-muted text-ui-xs mt-2 flex items-center justify-center gap-2 text-center"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: this is a loading notice, not the result of a calculation.
          role="status"
          aria-live="polite"
        >
          <span
            class="border-gold/40 border-t-gold inline-block h-4 w-4 animate-spin rounded-full border-2"
            aria-hidden="true"
          />
          <span>Loading board…</span>
        </div>
      </Show>

      <div class="-mx-6 mt-2 overflow-x-auto px-6">
        <div ref={containerRef} class="flex min-w-min justify-center">
          <a
            ref={anchorRef}
            id={id}
            data-pin-do="embedBoard"
            data-pin-board-width="320"
            data-pin-scale-height="240"
            data-pin-scale-width="80"
            href={props.url}
            aria-label={`Pinterest board for ${props.eventName}`}
          />
        </div>
      </div>
    </Show>
  );
}
