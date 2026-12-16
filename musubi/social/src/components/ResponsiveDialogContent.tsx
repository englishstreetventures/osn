import { DialogContent } from "@shared/ui/ui/dialog";
import type { ComponentProps } from "@solidjs/web";
import type { ParentComponent } from "solid-js";

type ResponsiveDialogContentProps = Omit<
  ComponentProps<typeof DialogContent>,
  "class" | "style" | "presentation"
>;

/**
 * The app's dialog, in its mobile face.
 *
 * Every dialog in `@musubi/social` is a bottom sheet below `md` and a centred
 * card at `md` and up, so the choice is made here once rather than at each of
 * the six call sites. `DialogContent`'s `presentation` variant is what draws it:
 * the anchor, the squared bottom corners, the `--ui-radius-sheet` grip and the
 * safe-area inset only mean anything together, which is why they are one name
 * rather than a class string a call site can get two-thirds right.
 *
 * The card is capped at 384px from `md` (`md:max-w-sm`), and the props take
 * no `class` or `style`. The sheet's rules sit behind `base:`, which has no
 * specificity, so a plain `max-w-*` at a call site would cap the sheet as well
 * and leave a phone with a narrow sheet pinned to its left edge. Padding and
 * layout go on the children.
 *
 * Focus goes back to the element that had it when the dialog opened, if that
 * element is still in the page; else it stays on `<body>`, since no app dialog
 * has a `DialogTrigger`. A caller that knows better passes `finalFocus`. Whether the dialog can be dismissed
 * is the `Dialog` root's `dismissible`.
 */
export const ResponsiveDialogContent: ParentComponent<ResponsiveDialogContentProps> = (props) => (
  <DialogContent presentation="sheet" class="md:max-w-sm" {...props} />
);
