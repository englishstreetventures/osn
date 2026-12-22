# Cire's marks

The one home of the brand's artwork. These are traced from the brand sheet and
stand in until the owner's vector files arrive.

| File                 | What it draws                                                           | Who reads it                                            |
| -------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------- |
| `monogram.svg`       | The whole monogram, with its crest                                      | `../wordmark.tsx`, cire/landing's `SiteNav.astro`       |
| `lockup.svg`         | "CIRE" over a smaller "WEDDINGS", as outlines                           | the same two                                            |
| `monogram-small.svg` | The monogram's C, with its two left-hand scrolls, and W, for 16 to 48px | `cire/invites/scripts/favicon.ts` and the favicon tests |

## Putting in the owner's files

1. Save each new drawing over the file of the same name. A drawing is `svg`, `g`
   and `path` tags only, with a `viewBox` cropped to the artwork, no `width` or
   `height`, and every path painted `currentColor`, by itself or by a tag round
   it. Take out what a drawing program adds: the XML line, comments, a title, ids
   and a path painted `none` that marks the artboard.
2. Round the path data to whole numbers, or to one decimal place in a small
   `viewBox`. The marks are in every page's HTML and again in the portals' code,
   so each has a byte ceiling: 6000 for `monogram.svg` and `lockup.svg`, 3000 for
   `monogram-small.svg`.
3. If no small mark comes with them, cut the C and the W out of the new monogram
   for `monogram-small.svg`. The crest and the right-hand scroll blur at 16px.
4. Run `bun run --cwd cire/invites favicon`, which draws every favicon again.
5. Run `bun run --cwd cire/ui test:run` and `test:browser`.
   `tests/brand.node.test.ts` refuses a file that breaks steps 1 and 2, and
   `tests/brand.browser.test.ts` one whose artwork does not fill its `viewBox`.
6. Commit it all together. No component changes: each one sets a height and takes
   the width from the drawing.
