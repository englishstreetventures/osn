import { menuLabelClass, menuRowClass, menuSeparatorClass } from "@shared/ui/ui/menu-classes";
import { MENU_TOUCH } from "@shared/ui/ui/menu-touch-classes";

/** A row of the floor's accent menus (Add, a chair's menu): `@shared/ui`'s
 *  accent menu row, its words at the start. */
export const MENU_ROW = `${menuRowClass("accent")} text-left`;

/** A row of a chair's menu in the phone's bottom sheet: `@shared/ui`'s 44px
 *  touch row, its words at the start. */
export const MENU_TOUCH_ROW = `${MENU_TOUCH.row} text-left`;

/** A group's caption in those menus: the accent eyebrow. */
export const MENU_GROUP = menuLabelClass("accent", "eyebrow");

/** The rule between groups. */
export const MENU_RULE = menuSeparatorClass("accent");

/** Lights a plain button row while the pointer is over it or it has focus,
 *  as the shared menus' rows light. */
export const highlightRow = {
  onPointerEnter: (event: PointerEvent) =>
    (event.currentTarget as HTMLElement).setAttribute("data-highlighted", ""),
  onPointerLeave: (event: PointerEvent) =>
    (event.currentTarget as HTMLElement).removeAttribute("data-highlighted"),
  onFocus: (event: FocusEvent) =>
    (event.currentTarget as HTMLElement).setAttribute("data-highlighted", ""),
  onBlur: (event: FocusEvent) =>
    (event.currentTarget as HTMLElement).removeAttribute("data-highlighted"),
};

/** Arrow keys move focus between the `[data-menu-row]` rows inside `panel`. */
export function moveBetweenRows(panel: HTMLElement | undefined, event: KeyboardEvent): void {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step || !panel) return;
  const rows = [...panel.querySelectorAll<HTMLElement>("[data-menu-row]")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  event.preventDefault();
  const next = at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length;
  rows[next]?.focus();
}
