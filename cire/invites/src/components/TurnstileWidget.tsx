import { epochMilliseconds } from "@shared/temporal/now";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createSignal, createUniqueId, onCleanup, onSettled, Show } from "solid-js";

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

let scriptPromise: Promise<void> | null = null;
function loadTurnstileScript(): Promise<void> {
  if (getTurnstile()) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const onReady = () => {
      const start = epochMilliseconds();
      const tick = () => {
        if (getTurnstile()) return resolve();
        if (epochMilliseconds() - start > 10_000)
          return reject(new Error("turnstile load timeout"));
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
      props.controls?.({
        reset: () => {
          const api = getTurnstile();
          if (!api || !widgetId) return;
          solved = false;
          try {
            api.reset(widgetId);
          } catch {}
          props.onToken(null);
        },
      });
    } catch {
      setFailed(true);
      props.onToken(null);
    }
  }

  function removeWidget() {
    const ts = getTurnstile();
    if (ts && widgetId) {
      try {
        ts.remove(widgetId);
      } catch {}
    }
    widgetId = undefined;
  }

  onSettled(() => {
    draw();
  });

  createEffect(
    () => props.theme,
    () => {
      if (widgetId === undefined || solved) return;
      if (container!.contains(document.activeElement)) container!.focus();
      setFailed(false);
      props.onToken(null);
      removeWidget();
      void draw();
    },
  );

  onCleanup(removeWidget);

  return (
    <Show when={siteKey}>
      <div class={props.class}>
        <div
          ref={container}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<fieldset>`: Cloudflare renders its widget into this element, and a fieldset brings its own border, padding and minimum width.
          role="group"
          aria-labelledby={labelId}
          tabindex="-1"
          class="focus-visible:outline-ui-focus focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid"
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
