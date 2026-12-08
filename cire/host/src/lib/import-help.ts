const KEY = "cire.import-help.seen.v1";

/** True once the guide has been shown expanded at least once. Never throws. */
export function hasSeenImportHelp(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** Remember that the guide has been met, so the next mount starts collapsed. */
export function markImportHelpSeen(): void {
  try {
    globalThis.localStorage?.setItem(KEY, "1");
  } catch {}
}

/** Test seam: forget the guide has been seen. */
export function resetImportHelpSeen(): void {
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {}
}
