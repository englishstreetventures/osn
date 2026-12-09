import { createRoot, createSignal, type Component } from "solid-js";

import { LOAD_FAILED } from "../components/ShellFrame";
import { clearShellError, showShellError } from "./shell-error";

type SheetModule = typeof import("../components/CreateProfileSheet");

const [open, setOpen] = createRoot(() => createSignal(false));
const [sheet, setSheet] = createRoot(() => createSignal<Component | undefined>(undefined));

/** Whether the sheet is open. */
export { open as createProfileOpen };

/** The sheet, once its chunk is in; `ShellNotices` draws it. */
export { sheet as createProfileSheet };

let loading: Promise<SheetModule> | undefined;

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
