import { createSharedSignal } from "./shared-signal";

export type ThemePref = "system" | "light" | "dark";
type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "osn-theme";

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {}
  return "system";
}

/** Resolve a preference to a concrete theme. Light only on an explicit light
 *  signal (OS says light, or user opted in); everything else is dark. */
export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref === "light") return "light";
  if (pref === "dark") return "dark";
  if (typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

function apply(theme: ResolvedTheme): void {
  setResolvedTheme(theme);
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  const colour = theme === "dark" ? "#1c1c1c" : "#ffffff";
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = colour;
  }
}

const [themePref, setThemePrefSignal] = createSharedSignal<ThemePref>(readPref());
const [resolvedTheme, setResolvedTheme] = createSharedSignal<ResolvedTheme>(
  resolveTheme(themePref()),
);

export { themePref, resolvedTheme };

/** Change the user's preference, persist it, and apply immediately. */
export function setThemePref(pref: ThemePref): void {
  setThemePrefSignal(pref);
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {}
  apply(resolveTheme(pref));
}

/** Apply the current preference and start reacting to OS + cross-tab changes.
 *  Call once at startup. The inline script in index.html has already applied
 *  the pre-paint theme; this re-applies (idempotent) and wires the listeners. */
export function initTheme(): void {
  apply(resolveTheme(themePref()));

  const mq = window.matchMedia("(prefers-color-scheme: light)");
  mq.addEventListener?.("change", () => {
    if (themePref() === "system") apply(resolveTheme("system"));
  });

  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY) return;
    const pref = readPref();
    setThemePrefSignal(pref);
    apply(resolveTheme(pref));
  });
}
