import { createSignal, type Accessor } from "solid-js";

import { DEFAULT_THEME, LIGHT_QUERY, type Theme } from "./theme-boot";
import { endIfStalled } from "./view-transition";

/**
 * Theme and haptics preference for a portal, under its own storage keys.
 *
 * Three-state on purpose. "system" is not the same choice as "dark": someone
 * who has never opened the menu should follow their OS, and someone who picked
 * dark at their desk should keep dark when their laptop flips to light at
 * sunset. Collapsing the two would silently convert the first into the second
 * the moment they opened the menu to look at it.
 *
 * The resolved theme is written to `data-theme` on `<html>`, which is the only
 * thing a portal's stylesheet reads. Nothing else in the app knows a theme
 * exists.
 *
 * A factory, not a module of signals: each portal keeps its own keys
 * (`cire.host.*`, `cire.vendor.*`) — `localStorage` is partitioned by origin
 * anyway, so a shared name would promise a continuity it cannot deliver — and
 * the signals have to hold the stored value before the first component reads
 * them, so the key has to arrive before they exist. A portal calls this once,
 * at module scope, and every component reads that one set.
 */

export type { Theme } from "./theme-boot";
export type ThemePreference = Theme | "system";

function isTheme(value: unknown): value is Theme {
  return value === "dark" || value === "light";
}

/** What the OS is currently asking for. */
export function systemTheme(): Theme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return DEFAULT_THEME;
  }
  return window.matchMedia(LIGHT_QUERY).matches ? "light" : DEFAULT_THEME;
}

/**
 * Write `data-theme` on `<html>`.
 *
 * Always the resolved theme, never the preference — including for "system",
 * where the attribute mirrors what the media query would have produced anyway.
 * Writing it unconditionally means one selector answers "what theme is this
 * document", for CSS, for a screenshot script, and for a test.
 */
export function applyTheme(resolved: Theme): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", resolved);
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let fading = 0;
let holding = false;

function holdPressesMidFade(): void {
  if (holding || typeof window === "undefined") return;
  holding = true;
  // WARNING: added before any popup opens, so it hears a press ahead of the window listener a popup adds.
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (fading === 0 || event.target !== document.documentElement) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}

function crossfade(update: () => void): void {
  if (
    typeof document === "undefined" ||
    typeof document.startViewTransition !== "function" ||
    typeof window.matchMedia !== "function" ||
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  ) {
    update();
    return;
  }
  fading += 1;
  const release = () => {
    fading -= 1;
  };
  const transition = document.startViewTransition(update);
  transition.finished.then(release, release);
  endIfStalled(transition);
}

export interface SetThemeOptions {
  /**
   * Cross-fade the page to the new theme. Only a choice made in a portal's
   * account menu asks for it; every other caller changes the theme at once.
   */
  readonly fade?: boolean;
}

export interface PreferenceKeys {
  /** Where the theme choice is stored; the boot script must read the same key. */
  readonly themeKey: string;
  /** Where the haptics switch is stored. */
  readonly hapticsKey: string;
}

export interface Preferences {
  /**
   * The stored choice. Anything unrecognised — a stale value, a key another tab
   * mangled, a browser that throws on `localStorage` in private mode — reads as
   * "system", which is the same answer a first-time visitor gets.
   */
  readThemePreference(): ThemePreference;
  /** Haptics are on unless the person turned them off. */
  readHapticsPreference(): boolean;
  /** The choice, including "system". What the menu puts a tick against. */
  themePreference: Accessor<ThemePreference>;
  /** The theme actually on screen. What a component branches on. */
  theme(): Theme;
  hapticsEnabled: Accessor<boolean>;
  /**
   * Store the choice and show it, at once. With `fade`, the page cross-fades to
   * the new theme where the browser has view transitions and the reader has
   * not asked for reduced motion, so the new choice and theme read back a frame
   * later there; it still changes at once everywhere else.
   */
  setThemePreference(next: ThemePreference, options?: SetThemeOptions): void;
  setHapticsEnabled(next: boolean): void;
  /**
   * Start following the OS. The boot script resolved the theme once; this
   * keeps it resolved, so someone on "system" whose machine flips at sunset
   * sees the portal flip with it without a reload. Returns its own teardown so
   * a test can undo it.
   */
  initTheme(): () => void;
}

/**
 * The portal's preferences, under its keys. In a browser the first call also
 * starts the listener that drops a press on `<html>` while a fade runs; it
 * must hear that press before any popup does, so call this before a popup
 * can open, as a portal does at module scope.
 */
export function createPreferences(keys: PreferenceKeys): Preferences {
  holdPressesMidFade();
  function readThemePreference(): ThemePreference {
    try {
      if (typeof localStorage === "undefined") return "system";
      const stored = localStorage.getItem(keys.themeKey);
      return isTheme(stored) ? stored : "system";
    } catch {
      return "system";
    }
  }

  function readHapticsPreference(): boolean {
    try {
      if (typeof localStorage === "undefined") return true;
      return localStorage.getItem(keys.hapticsKey) !== "off";
    } catch {
      return true;
    }
  }

  const [preference, setPreferenceSignal] = createSignal<ThemePreference>(readThemePreference());
  const [system, setSystem] = createSignal<Theme>(systemTheme());
  let hapticsNow = readHapticsPreference();
  const [hapticsOn, setHapticsSignal] = createSignal<boolean>(hapticsNow);
  const hapticsEnabled = () => {
    hapticsOn();
    return hapticsNow;
  };

  function theme(): Theme {
    const chosen = preference();
    return chosen === "system" ? system() : chosen;
  }

  return {
    readThemePreference,
    readHapticsPreference,
    themePreference: preference,
    theme,
    hapticsEnabled,
    setThemePreference(next, options) {
      try {
        if (next === "system") localStorage.removeItem(keys.themeKey);
        else localStorage.setItem(keys.themeKey, next);
      } catch {}
      const update = () => {
        setPreferenceSignal(next);
        applyTheme(next === "system" ? system() : next);
      };
      if (options?.fade) crossfade(update);
      else update();
    },
    setHapticsEnabled(next) {
      hapticsNow = next;
      setHapticsSignal(next);
      try {
        localStorage.setItem(keys.hapticsKey, next ? "on" : "off");
      } catch {}
    },
    initTheme() {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return () => {};
      }
      const query = window.matchMedia(LIGHT_QUERY);
      const onChange = (event: MediaQueryListEvent) => {
        const next: Theme = event.matches ? "light" : DEFAULT_THEME;
        setSystem(next);
        if (preference() === "system") applyTheme(next);
      };
      query.addEventListener("change", onChange);
      const now = systemTheme();
      setSystem(now);
      const chosen = preference();
      applyTheme(chosen === "system" ? now : chosen);
      return () => query.removeEventListener("change", onChange);
    },
  };
}
