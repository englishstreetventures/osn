import { clsx } from "../lib/utils";

/**
 * The ink a copy glyph takes. `current` is its control's own ink, so it reads
 * as part of the label and fades or highlights with it. `tertiary` is the
 * contract's resting-icon ink, for a host whose icons rest lighter than the
 * words beside them (Musubi's `--subtle`, `musubi/social/DESIGN.md` §Icons).
 */
export type CopyGlyphTone = "current" | "tertiary";

const TONE = {
  current: "",
  tertiary: "base:text-ui-ink-tertiary",
} satisfies Readonly<Record<CopyGlyphTone, string>>;

/**
 * The copy glyph — two overlapping rounded squares — that leads the words of
 * every control that copies to the clipboard, in every product. It is
 * lucide's `copy` (lucide-solid 1.66.0), the shape the cire host portal draws
 * through lucide itself, at the same 1.75 stroke; `cire/host`'s
 * `tests/components/copy-glyph.dom.test.tsx` holds the two equal.
 *
 * 14px, the size every product draws a glyph beside its words at. The
 * `width` and `height` attributes hold that size even where no stylesheet
 * reaches it. Always hidden from assistive technology: the control's words,
 * or its `aria-label`, name it, and the glyph adds nothing to them. `class`
 * is for layout; nothing else about it is the caller's.
 *
 * Path data: Lucide, ISC License, Copyright (c) 2026 Lucide Icons and
 * Contributors. Permission to use, copy, modify, and/or distribute this
 * software for any purpose with or without fee is hereby granted, provided
 * that the above copyright notice and this permission notice appear in all
 * copies.
 */
export function CopyGlyph(props: { tone?: CopyGlyphTone; class?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={clsx("base:size-3.5 base:shrink-0", TONE[props.tone ?? "current"], props.class)}
    >
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  );
}
