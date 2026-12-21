import { commands, page } from "vitest/browser";

import type { CancelButton } from "./browser-commands";

const typed = commands as unknown as {
  cancelButton: (o: {
    selector: string;
    properties: readonly string[];
    hover?: boolean;
    settle?: number;
  }) => Promise<CancelButton>;
};

const PROPERTIES = [
  "appearance",
  "background-color",
  "opacity",
  "pointer-events",
  "visibility",
  "forced-color-adjust",
  "transition-property",
  "transition-duration",
  "transition-timing-function",
  "mask-image",
] as const;

/**
 * The clear button Chromium draws inside a search field: its computed style
 * and border box, read through the DevTools protocol. With `hover`, the real
 * pointer rests on the button for `settle` milliseconds first.
 */
export function cancelButton(
  input: Element,
  options: { hover?: boolean; settle?: number } = {},
): Promise<CancelButton> {
  return typed.cancelButton({
    selector: page.elementLocator(input).selector,
    properties: PROPERTIES,
    ...options,
  });
}
