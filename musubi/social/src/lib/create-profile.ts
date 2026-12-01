import { createRoot, createSignal, type Component } from "solid-js";

import { LOAD_FAILED } from "../components/ShellFrame";
import { clearShellError, showShellError } from "./shell-error";

/**
 * The create-profile sheet, one for the page: the account menu's "Add a
 * profile", in either shell, and Settings' profiles open the same one.
 *
 * The sheet is a chunk of its own, since it carries `@osn/auth-ui`'s form and
 * few visits make a profile. It is fetched when something that can open it
 * shows — the account menu opening, Settings' profiles drawing — and a press
 * opens it once it is in, so it never opens later, unasked: a load that fails
 * says to reload, in the shell's line above the page (`shell-error.ts`), and
 * opens nothing. `ShellNotices` draws it once loaded, above
 * the shell switch, so an open sheet survives the window crossing 768px.
 */

type SheetModule = typeof import("../components/CreateProfileSheet");

const [open, setOpen] = createRoot(() => createSignal(false));
const [sheet, setSheet] = createRoot(() => createSignal<Component | undefined>(undefined));

/** Whether the sheet is open. */
export { open as createProfileOpen };

/** The sheet, once its chunk is in; `ShellNotices` draws it. */
export { sheet as createProfileSheet };

let loading: Promise<SheetModule> | undefined;

/** Fetches the sheet's chunk once; a failed fetch is not kept, so a later one can succeed. */
function load(): Promise<SheetModule> {
  loading ??= import("../components/CreateProfileSheet").then(
    (module) => {
      setSheet(() => module.CreateProfileSheet);
      return module;
    },
    (err: unknown) => {
      loading = undefined;
      throw err;
    },
  );
  return loading;
}

/** Starts fetching the sheet, for something about to offer it. */
export function preloadCreateProfile(): void {
  load().catch(() => undefined);
}

/** Opens the sheet once it is in, or says to reload. */
export async function openCreateProfile(): Promise<void> {
  clearShellError();
  try {
    await load();
  } catch {
    showShellError(LOAD_FAILED);
    return;
  }
  setOpen(true);
}

export function closeCreateProfile(): void {
  setOpen(false);
}
