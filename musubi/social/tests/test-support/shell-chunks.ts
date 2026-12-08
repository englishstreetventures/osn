import { shells } from "../../src/App";

/** The rail's load: `Sidebar`. */
export function railChunks(): Promise<void> {
  return shells.rail.load();
}

/** The phone top bar's load: `MobileChrome`. */
export function topBarChunks(): Promise<void> {
  return shells.topBar.load();
}

/** The shell dialogs' chunk, which a signed-out shell's Sign in waits for. */
export function dialogChunk(): Promise<void> {
  return import("../../src/components/ShellDialogSet").then(() => undefined);
}
