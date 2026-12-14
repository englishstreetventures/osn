import { createEffect, createSignal, createUniqueId, onCleanup, onSettled, Show } from "solid-js";

import { LoadFailed } from "./LoadFailed";

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const SCRIPT_ID = "cf-turnstile-script";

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

const SCRIPT_HOST = new URL(SCRIPT_SRC).host;

const LOAD_DEADLINE_MS = 15_000;

const LOAD_POLL_MS = 50;

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (getTurnstile()) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
  const attempt = new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const onError = () => finish(new Error("turnstile script error"));
    const deadline = setTimeout(
      () => finish(new Error("turnstile load timeout")),
      LOAD_DEADLINE_MS,
    );
    function finish(error?: Error) {
      done = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      script?.removeEventListener("error", onError);
      script?.removeEventListener("load", look);
      if (error) reject(error);
      else resolve();
    }
    function look() {
      if (done) return;
      clearTimeout(timer);
      if (getTurnstile()) return finish();
      timer = setTimeout(look, LOAD_POLL_MS);
    }
    const loading = !script;
    if (!script) {
      script = document.createElement("script");
      script.id = SCRIPT_ID;
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener("error", onError, { once: true });
    script.addEventListener("load", look, { once: true });
    if (!loading) look();
  });
  scriptPromise = attempt;
  const settled = () => {
    if (scriptPromise === attempt) scriptPromise = null;
  };
  attempt.then(settled, () => {
    settled();
    script?.remove();
  });
  return attempt;
}

export interface TurnstileWidgetProps {
  /**
   * The build-time `PUBLIC_TURNSTILE_SITEKEY` from the consuming app. Undefined
   * / blank ⇒ Turnstile not configured ⇒ renders nothing.
   */
  siteKey?: string;
  /** Fires with a fresh token on success, `null` on expiry/error. */
  onToken: (token: string | null) => void;
  /**
   * Handed a `reset()` once the widget has rendered. Turnstile tokens are
   * SINGLE-USE: once a token has been submitted to (and redeemed by) a backend,
   * calling `reset()` discards it and asks Cloudflare for a fresh challenge —
   * the new token arrives via `onToken`. Without this, a form that re-submits
   * (e.g. a failed/retried sign-in) replays the already-redeemed token and the
   * server fails it closed (`timeout-or-duplicate`), trapping the user in a
   * login loop. The callback is a no-op until the widget exists, so callers can
   * invoke it unconditionally.
   */
  onReady?: (controls: { reset: () => void }) => void;
  /**
   * Optional sentence naming a way on that needs no challenge, added to the
   * line a failed load shows when a host offers an unchallenged fallback.
   * Absent where every path requires the challenge (SignIn, Register,
   * RecoveryLoginForm).
   */
  alternative?: string;
  /**
   * The challenge's colour scheme. `"auto"` (the default) follows the device;
   * a host with a theme of its own passes that, so the challenge matches the
   * page. Turnstile fixes the theme at render time, so a change while the
   * challenge is unsolved draws it again; a solved one keeps its theme.
   */
  theme?: "light" | "dark" | "auto";
  class?: string;
}

/** True when a usable sitekey is provided. */
export function turnstileEnabled(siteKey: string | undefined): boolean {
  return !!siteKey && siteKey.trim() !== "";
}

export function TurnstileWidget(props: TurnstileWidgetProps) {
  const siteKey = () => (props.siteKey && props.siteKey.trim() !== "" ? props.siteKey : undefined);
  const [failed, setFailed] = createSignal(false);
  const labelId = createUniqueId();
  let container: HTMLDivElement | undefined;
  let widgetId: string | undefined;
  let disposed = false;
  let solved = false;
  let attempts = 0;

  function removeWidget() {
    solved = false;
    const ts = getTurnstile();
    if (ts && widgetId !== undefined) {
      try {
        ts.remove(widgetId);
      } catch {}
    }
    widgetId = undefined;
  }

  function fail() {
    setFailed(true);
    props.onToken(null);
  }

  function show() {
    const key = siteKey();
    if (!key || !container) return;
    const attempt = ++attempts;
    const current = () => !disposed && attempt === attempts;
    loadTurnstileScript()
      .then(() => {
        if (!current()) return;
        const ts = getTurnstile();
        if (!ts || !container) {
          fail();
          return;
        }
        widgetId = ts.render(container, {
          sitekey: key,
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
          "error-callback": fail,
        });
        props.onReady?.({
          reset: () => {
            const api = getTurnstile();
            if (!api || widgetId === undefined) return;
            solved = false;
            props.onToken(null);
            try {
              api.reset(widgetId);
            } catch {}
          },
        });
        return;
      })
      .catch(() => {
        if (current()) fail();
      });
  }

  function retry() {
    setFailed(false);
    removeWidget();
    container?.focus();
    show();
  }

  onSettled(() => {
    show();
  });

  createEffect(
    () => props.theme,
    () => {
      if (disposed || !container || solved) return;
      if (container.contains(document.activeElement)) container.focus();
      setFailed(false);
      props.onToken(null);
      removeWidget();
      show();
    },
    { defer: true },
  );

  onCleanup(() => {
    disposed = true;
    removeWidget();
  });

  const failureLine = () =>
    [
      `Couldn't load the verification challenge. A content blocker, a browser extension or a network that blocks ${SCRIPT_HOST} can stop it. Turn the blocker off for this site, or use another network.`,
      props.alternative,
    ]
      .filter(Boolean)
      .join(" ");

  return (
    <Show when={siteKey()}>
      <div class={props.class}>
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
          <div class="mt-2">
            <LoadFailed lead={failureLine()} error={undefined} onRetry={retry} />
          </div>
        </Show>
      </div>
    </Show>
  );
}
