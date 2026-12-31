/** The most characters one message holds, counted after trimming. */
export const TEXT_LIMIT = 4000;

/** The most characters an address to answer holds. */
export const ADDRESS_LIMIT = 320;

const ADDRESS = /^[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp},;<>"@]+@[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp},;<>"@]+$/u;

/**
 * What stops a message being sent, by the support Worker's own count. A copy of
 * its rule, so a browser loads none of the Worker's code; a test in
 * `tools/local-support` holds the two together.
 */
export function textProblem(text: string): "empty" | "long" | null {
  const { length } = text.trim();
  if (length === 0) return "empty";
  return length > TEXT_LIMIT ? "long" : null;
}

/**
 * Whether the support Worker takes `address` as one to answer: one address, no
 * name and no list. A copy of `replyToProblem` (`@shared/email`) and the
 * Worker's length limit, held to both by tests in `tools/local-support`. Trim
 * what was typed first.
 */
export function isReplyAddress(address: string): boolean {
  return address.length <= ADDRESS_LIMIT && ADDRESS.test(address);
}
