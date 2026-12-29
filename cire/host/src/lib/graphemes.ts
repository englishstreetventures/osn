let graphemeSegmenter: Intl.Segmenter | undefined;

/** `text` as what reads as one character each: an emoji, a joined family, a
 *  letter and its accents. By code point where there is no `Intl.Segmenter`. */
export function graphemes(text: string): string[] {
  if (typeof Intl.Segmenter !== "function") return Array.from(text);
  graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return Array.from(graphemeSegmenter.segment(text), (part) => part.segment);
}
