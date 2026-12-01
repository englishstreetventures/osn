import { createRoot, createSignal } from "solid-js";

/**
 * The shell's line about an action the account menu ran — a profile switch,
 * a sign-out, the create-profile sheet's load — which has no field or button
 * of its own left on screen once the menu closes. One for the page, not one
 * per shell, so a line set from either shell's menu stays when the window
 * crosses 768px. `ShellNotices` draws it above the page (DESIGN.md §Empty
 * states and failed loads, A failed action).
 *
 * Each of those actions clears it as it starts, so a second failure mounts
 * the line again and is announced again.
 */
const [line, setLine] = createRoot(() => createSignal<string | null>(null));

/** The line to show, or `null`. */
export { line as shellError };

/** Shows `sentence` as the shell's line. */
export function showShellError(sentence: string): void {
  setLine(sentence);
}

export function clearShellError(): void {
  setLine(null);
}
