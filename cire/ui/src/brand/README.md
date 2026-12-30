# Cire's marks

The one home of the brand's artwork, drawn from the designer's final vector
files.

| File           | What it draws                                 | Who reads it                                                                                               |
| -------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `monogram.svg` | The whole monogram, with its crest            | `../wordmark.tsx`, cire/landing's `SiteNav.astro`, `cire/invites/scripts/favicon.ts` and the favicon tests |
| `lockup.svg`   | "CIRE" over a smaller "WEDDINGS", as outlines | `../wordmark.tsx` and `SiteNav.astro`                                                                      |

## Replacing a drawing

`monogram.svg` is the designer's **Icon**. `lockup.svg` is the lettering of the
**Alternative Logo**, without its monogram: that one sets a large CIRE over a
smaller WEDDINGS, to stand beside the monogram. The designer's **Wordmark** sets
both words at one size and is much wider, so it does not fit the bars. Any of the
designer's colour versions will do as a source, since a drawing here takes the
colour of the surface it sits on.

1. Save each new drawing over the file of the same name. A drawing is `svg`, `g`
   and `path` tags only, with a `viewBox` cropped to the artwork, no `width` or
   `height`, and every path painted `currentColor`, by itself or by a tag round
   it. Take out what a drawing program adds: the XML line, comments, a title, ids
   and a path painted `none` that marks the artboard.
2. Scale the drawing up so that whole numbers hold its curves, and round the
   path data to them. The two here are 20 times the designer's size. The marks
   are in every page's HTML and again in the portals' code, so each has a byte
   ceiling of 6000.
3. Run `bun run --cwd cire/invites favicon`, which draws every favicon again.
4. Run `bun run --cwd cire/ui test:run` and `test:browser`.
   `tests/brand.node.test.ts` refuses a file that breaks steps 1 and 2, and
   `tests/brand.browser.test.ts` one whose artwork does not fill its `viewBox`.
5. Commit it all together. No component changes: each one sets a height and takes
   the width from the drawing.
