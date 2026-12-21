import { commands, page } from "vitest/browser";

import type { CancelButton } from "./browser-commands";
import { decoded, type Picture } from "./painted";

const typed = commands as unknown as {
  cancelButton: (o: {
    selector: string;
    properties: readonly string[];
    hover?: boolean;
    picture?: boolean;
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
 * pointer moves onto the button first.
 */
export function cancelButton(
  input: Element,
  options: { hover?: boolean } = {},
): Promise<CancelButton> {
  return typed.cancelButton({
    selector: page.elementLocator(input).selector,
    properties: PROPERTIES,
    ...options,
  });
}

/** What the page paints over a search field's clear button, one pixel per CSS pixel. */
export async function cancelButtonPicture(input: Element): Promise<Picture> {
  const { png } = await typed.cancelButton({
    selector: page.elementLocator(input).selector,
    properties: [],
    picture: true,
  });
  if (!png) throw new Error("no picture of the clear button");
  return decoded(png, 1);
}
