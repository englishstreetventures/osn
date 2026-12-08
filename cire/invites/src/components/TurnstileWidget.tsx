import { Notice } from "@shared/ui/ui/notice";
import {
  createEffect,
  createSignal,
  createUniqueId,
  on,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";

/**
 * Cloudflare Turnstile widget — KEY-OPTIONAL Solid island for the guest site.
 *
 * Mirrors the maps-embed key-optional pattern (`MapPreview`): the sitekey is
 * read from `import.meta.env.PUBLIC_TURNSTILE_SITEKEY`, statically inlined by
 * Vite at build time. When it is absent (no key configured yet), the component
 * renders NOTHING and the form behaves exactly as before — so this ships safely
 * before the widget exists. When present, it lazily injects Cloudflare's small
 * `api.js` script (only on first use, never unconditionally), renders the
 * widget explicitly, and reports the token via `onToken`.
 *
 * The sitekey is public by design (it is embedded in client HTML); the secret
 * lives only on the Worker. The `data-action` carries the Spin telemetry marker.
 *
 * Contract for the parent form:
 *  - Read `PUBLIC_TURNSTILE_SITEKEY` (via {@link turnstileEnabled}) to decide
 *    whether a token is REQUIRED before submit. When the key is unset, submit
 *    proceeds with no token (server skips siteverify too).
 *  - When the key is set, gate submit on a non-null token from `onToken`.
 */

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const SCRIPT_ID = "cf-turnstile-script";

/** The build-time sitekey, or undefined when Turnstile is not configured. */
export function turnstileSiteKey(): string | undefined {
  const key = import.meta.env.PUBLIC_TURNSTILE_SITEKEY;
  return key && key.trim() !== "" ? key : undefined;
}

/** True when a sitekey is configured (the widget will render + gate submit). */
export function turnstileEnabled(): boolean {
  return turnstileSiteKey() !== undefined;
}

/** Minimal shape of the global `turnstile` object we call. */
interface TurnstileApi {
  render(
    el: HTMLElement,
    opts: {
      sitekey: string;
      action?: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
      "timeout-callback"?: () => void;
      theme?: "light" | "dark" | "auto";
    },
  ): string;
  remove(widgetId: string): void;
  reset(widgetId?: string): void;
}

function getTurnstile(): TurnstileApi | undefined {
  return (globalThis as { turnstile?: TurnstileApi }).turnstile;
}

/** Inject Cloudflare's api.js once; resolve when `window.turnstile` is ready. */
let scriptPromise: Promise<void> | null = null;
function loadTurnstileScript(): Promise<void> {
  if (getTurnstile()) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const onReady = () => {
      // api.js may set `window.turnstile` slightly after `load`; poll briefly.
      const start = Date.now();
      const tick = () => {
        if (getTurnstile()) return resolve();
        if (Date.now() - start > 10_000) return reject(new Error("turnstile load timeout"));
        setTimeout(tick, 50);
      };
      tick();
    };
    if (existing) {
      if (getTurnstile()) resolve();
      else existing.addEventListener("load", onReady, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", onReady, { once: true });
    script.addEventListener("error", () => reject(new Error("turnstile script error")), {
      once: true,
    });
    document.head.appendChild(script);
  });
  return scriptPromise;
}

interface TurnstileWidgetProps {
  /**
   * Fires with a fresh token on success, and with `null` when the token expires
   * / errors so the parent can re-disable submit. No-op when Turnstile is off.
   */
  onToken: (token: string | null) => void;
  /**
   * The challenge's colour scheme. `"auto"` (the default) follows the device;
   * the claim form passes the invite's own scheme so the challenge matches the
   * surface it sits on. A change while the challenge is unsolved draws it
   * again; a solved one keeps its token and theme.
   */
  theme?: "light" | "dark" | "auto";
  /** Optional extra classes on the wrapper. */
  class?: string;
  /**
   * Receives an imperative handle once the widget is live (never called when
   * Turnstile is unconfigured, since there is no widget to drive).
   *
   * `reset()` discards the current token and issues a fresh challenge. A form
   * that can be RETURNED TO — as the claim form now can, via "Use a different
   * claim code" — needs this: tokens are single-use, so the second submission
   * must carry a new one or the server answers `timeout-or-duplicate`.
   */
  controls?: (handle: TurnstileControls) => void;
}

export interface TurnstileControls {
  /** Discard the spent token and re-run the challenge for a fresh one. */
  reset: () => void;
}

/**
 * Renders the Turnstile challenge when a sitekey is configured; renders nothing
 * otherwise. Cleans up the widget instance on unmount.
 */
export function TurnstileWidget(props: TurnstileWidgetProps) {
  const siteKey = turnstileSiteKey();
  const [failed, setFailed] = createSignal(false);
  const labelId = createUniqueId();
  let container: HTMLDivElement | undefined;
  let widgetId: string | undefined;
  // True from a token's arrival to its expiry, a reset or the next draw.
  let solved = false;

  async function draw() {
    if (!siteKey || !container) return;
    try {
      await loadTurnstileScript();
      const ts = getTurnstile();
      if (!ts || !container) {
        setFailed(true);
        return;
      }
      widgetId = ts.render(container, {
        sitekey: siteKey,
        // Spin telemetry marker (account-level aggregate; carries no PII).
        action: "turnstile-spin-v1",
        theme: props.theme ?? "auto",
        callback: (token) => {
          solved = true;
          setFailed(false);
          props.onToken(token);
        },
        "expired-callback": () => {
          solved = false;
          props.onToken(null);
        },
        "timeout-callback": () => {
          solved = false;
          props.onToken(null);
        },
        "error-callback": () => {
          solved = false;
          setFailed(true);
          props.onToken(null);
        },
      });
      // Hand the parent its reset lever now that `widgetId` exists. Reported
      // only on the success path — a widget that never rendered has nothing to
      // reset, and the parent's `?.()` call sites degrade to a no-op.
      props.controls?.({
        reset: () => {
          const api = getTurnstile();
          if (!api || !widgetId) return;
          solved = false;
          try {
            api.reset(widgetId);
          } catch {
            // Widget already torn down — nothing to re-challenge.
          }
          // Drop the spent token immediately rather than waiting for the fresh
          // `callback`, so submit is gated for the gap in between.
          props.onToken(null);
        },
      });
    } catch {
      // Network failure loading api.js — or a synchronous render() throw.
      // Surface a hint; the parent keeps submit disabled because no token
      // ever arrives (fail-closed on the UX side too — the server enforces
      // the real gate).
      setFailed(true);
      props.onToken(null);
    }
  }

  function removeWidget() {
    const ts = getTurnstile();
    if (ts && widgetId) {
      try {
        ts.remove(widgetId);
      } catch {
        // Widget already torn down — ignore.
      }
    }
    widgetId = undefined;
  }

  onSettled(() => {
    draw();
  });

  // Turnstile fixes the theme at render time and has no call to change it, so
  // a new theme means drawing the challenge again. A challenge the guest has
  // passed stays as it is: a theme change never throws away a solved check.
  // Before the first draw lands there is nothing to replace; that draw reads
  // the current theme itself.
  createEffect(
    on(
      () => props.theme,
      () => {
        if (widgetId === undefined || solved) return;
        // Focus inside the frame would fall to the page when it goes.
        // A widget id exists only once a draw has rendered into the container.
        if (container!.contains(document.activeElement)) container!.focus();
        setFailed(false);
        props.onToken(null);
        removeWidget();
        void draw();
      },
    ),
  );

  onCleanup(removeWidget);

  return (
    <Show when={siteKey}>
      <div class={props.class}>
        {/* A group named by the label below, and where focus waits while a
            theme change replaces the frame: `tabindex="-1"` takes it from
            code, never from Tab, and it draws no mark, since it is where focus
            is put, not a control. */}
        <div
          ref={container}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<fieldset>`: Cloudflare renders its widget into this element, and a fieldset brings its own border, padding and minimum width.
          role="group"
          aria-labelledby={labelId}
          tabindex="-1"
          class="focus:outline-none"
        />
        <span id={labelId} class="sr-only">
          Human verification challenge
        </span>
        <Show when={failed()}>
          <Notice size="inline" tone="danger" alert class="mt-2">
            Couldn&apos;t load the verification challenge. Refresh and try again.
          </Notice>
        </Show>
      </div>
    </Show>
  );
}
