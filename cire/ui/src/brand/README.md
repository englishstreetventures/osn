# Cire's marks

The one home of the brand's artwork. These are traced from the brand sheet and
stand in until the owner's vector files arrive.

| File                 | What it draws                                         | Who reads it                                           |
| -------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `monogram.svg`       | The whole monogram, with its crest                    | `../wordmark.tsx`, cire/landing's `SiteNav.astro`      |
| `lockup.svg`         | "CIRE" over a smaller "WEDDINGS", as outlines         | the same two                                           |
| `monogram-small.svg` | The monogram's C and W alone, for an icon of 16 to 48px | `cire/invites/scripts/favicon.ts` and the favicon tests |

## Putting in the owner's files

1. Save each new drawing over the file of the same name. A drawing is `svg`, `g`
   and `path` only, with a `viewBox` cropped to the artwork, no `width` or
   `height`, and `currentColor` as its one paint.
   `cire/ui/tests/brand.node.test.ts` refuses anything else.
2. If no small mark comes with them, cut the C and the W out of the new monogram
   for `monogram-small.svg`. The crest and the scrolls blur at 16px.
3. Run `bun run --cwd cire/invites favicon`, which draws every favicon again.
4. Commit it all together. No component changes: each one sets a height and takes
   the width from the drawing.
