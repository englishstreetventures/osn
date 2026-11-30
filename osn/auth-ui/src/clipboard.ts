import { createSignal, onCleanup } from "solid-js";

/** How long "Copied" stays in the copy's live region. */
export const COPIED_MS = 2000;
const COPIED = "Copied";

export interface Copy {
  /**
   * Writes `text` to the clipboard. What it says once the write lands counts
   * only while `stillShown()` holds: a write that lands, or is refused, after
   * what it copied has gone says nothing.
   */
  copy(text: string, stillShown: () => boolean): Promise<void>;
  /** The live region's words: "Copied", or nothing. */
  said(): string;
  /** The refused write's line, or null. */
  failure(): string | null;
  /** Clears both, for content that is going or a new set arriving. */
  reset(): void;
}

/**
 * A Copy button's outcome, said where its own words cannot be: "Copied" in a
 * live region beside or under the button for `COPIED_MS`, or the view's line
 * for a refused write. Used by `RecoveryCodesView` (the new codes) and
 * `TotpView` (the setup key). Internal to this package. `refused` is the
 * view's line for a write the browser refuses or cannot make.
 */
export function createCopy(refused: string): Copy {
  const [said, setSaid] = createSignal("");
  const [failure, setFailure] = createSignal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // VoiceOver skips a message the same as the last it read, even with the
  // region emptied between: a no-break space makes each one new.
  let last = "";

  function reset() {
    clearTimeout(timer);
    setSaid("");
    setFailure(null);
  }

  onCleanup(() => clearTimeout(timer));

  async function copy(text: string, stillShown: () => boolean) {
    reset();
    try {
      // A browser with no clipboard API throws here too, into the same line.
      await navigator.clipboard.writeText(text);
    } catch {
      if (stillShown()) setFailure(refused);
      return;
    }
    if (!stillShown()) return;
    const message = last === COPIED ? `${COPIED} ` : COPIED;
    last = message;
    setSaid(message);
    timer = setTimeout(() => setSaid(""), COPIED_MS);
  }

  return { copy, said, failure, reset };
}
