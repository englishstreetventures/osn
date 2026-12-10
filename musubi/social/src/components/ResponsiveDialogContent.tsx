import { DialogContent } from "@shared/ui/ui/dialog";
import type { ComponentProps } from "@solidjs/web";
import { omit, type ParentComponent } from "solid-js";

type ResponsiveDialogContentProps = Omit<ComponentProps<"div">, "class" | "id" | "style"> &
  Pick<ComponentProps<typeof DialogContent>, "id" | "onEscapeKeyDown" | "onInteractOutside"> & {
    /** Runs as the dialog opens, before Kobalte moves focus into it. */
    onOpenAutoFocus?: (event: Event) => void;
    /**
     * Runs as the dialog closes, before focus goes back to its opener. Call
     * `preventDefault()` after focusing an element yourself.
     */
    onCloseAutoFocus?: (event: Event) => void;
    /**
     * False while the dialog refuses to close, as a busy one does: a drag down
     * the sheet then gives and goes back, and Escape and a press outside close
     * nothing. Disable Cancel too, or have it ask first and run the same
     * handler from `onEscapeKeyDown` and `onInteractOutside`, which run before
     * the refusal (the sign-in dialog while a recovery session is held).
     */
    dismissible?: boolean;
  };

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
 * no `class`, `classList` or `style`. The sheet's rules sit behind `base:`,
 * which has no specificity, so a plain `max-w-*` at a call site would cap the
 * sheet as well and leave a phone with a narrow sheet pinned to its left
 * edge. Padding and layout go on the children.
 *
 * Focus goes back to the element that had it when the dialog opened, if that
 * element is still in the page. It is read as the panel mounts, before
 * anything inside it can take focus. No app dialog has a `Dialog.Trigger`, so
 * without this Kobalte leaves focus on `<body>`. A caller's `onCloseAutoFocus`
 * runs first, and one that calls `preventDefault()` decides instead.
 */
export const ResponsiveDialogContent: ParentComponent<ResponsiveDialogContentProps> = (props) => {
  const others = omit(props, "onOpenAutoFocus", "onCloseAutoFocus", "ref");
  let opener: HTMLElement | null = null;

  function readOpener(panel: HTMLDivElement) {
    const active = document.activeElement;
    opener = active instanceof HTMLElement && active !== document.body ? active : null;
    const forward = props.ref;
    if (typeof forward === "function") forward(panel);
  }

  function onCloseAutoFocus(event: Event) {
    const target = opener;
    props.onCloseAutoFocus?.(event);
    if (event.defaultPrevented || !target?.isConnected) return;
    event.preventDefault();
    target.focus();
  }

  return (
    <DialogContent
      presentation="sheet"
      class="md:max-w-sm"
      ref={readOpener}
      onOpenAutoFocus={(event: Event) => props.onOpenAutoFocus?.(event)}
      onCloseAutoFocus={onCloseAutoFocus}
      {...others}
    />
  );
};
