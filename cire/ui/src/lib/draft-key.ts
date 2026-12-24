/** The key one message goes to the API under. */
export interface DraftKey {
  /**
   * The key for `draft`: the one it had last time when the same draft is sent
   * again after a failure, and a new one for any other.
   */
  keyFor: (draft: string) => string;
  /** The draft went through, so even the same words are a new message. */
  sent: () => void;
}

/**
 * Names what is being written, so the API knows a send that is made again after
 * a failure and stores it once. Make one beside the draft it names: it lives in
 * memory and goes when the draft does.
 */
export function createDraftKey(): DraftKey {
  let held: { draft: string; key: string } | null = null;
  return {
    keyFor(draft) {
      if (held?.draft !== draft) held = { draft, key: crypto.randomUUID() };
      return held.key;
    },
    sent() {
      held = null;
    },
  };
}
