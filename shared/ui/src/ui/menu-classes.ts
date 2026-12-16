import { PANEL_CORNER } from "./panel-placement";

/**
 * The menu's look, as class strings.
 *
 * `dropdown-menu.tsx` builds every class it renders from here, so a menu's
 * panel, rows, labels and separator have one home. The guest site's own link
 * menu, which loads no menu library, takes its rows from
 * `menu-touch-classes.ts` instead, so a stylesheet that draws no house menu
 * can leave this file unscanned.
 *
 * Two variants, chosen once on the panel:
 *
 * - `default` — the shared look musubi's account menu and pulse's two menus
 *   draw. It grows from the corner facing its trigger and shrinks a little as
 *   it leaves, on the shared motion tokens (`tokens.css`); UI SDK keeps it
 *   drawn while that exit runs. Its strings are frozen:
 *   `tests/dropdown-menu-default.browser.test.tsx` reads them back literally,
 *   because that is the only thing that keeps those apps unmoved by a change
 *   made for cire, and it measures a row's corner as well. A focused row is
 *   marked by its sunk fill; a contrast theme drops the fill, so the row's
 *   outline is hidden only while it has focus, and the theme paints it.
 *   Hidden at rest as well, it would ring every row.
 * - `accent` — cire's portal look: the raised panel at the 10px corner with
 *   the floating shadow, rows in full ink at cire's 6px, the highlighted row a
 *   10% accent wash with readable accent ink. It opens with a short pop from the
 *   corner facing its trigger, from the shared `--ui-scale-enter`, and closes
 *   at once: no transition on it or inside it runs as it leaves, so a row's
 *   colour change cannot hold it on the page.
 *
 * In both looks the separator is a fill, so it draws a top border in a
 * contrast theme alone, and a row's corner is the contract's menu-row role
 * (`rounded-ui-menu-row`), which falls back to the app's small corner, so an
 * app that maps no menu-row corner draws its rows there.
 *
 * The accent look reads an app's own `--elev-2`, `--dur-fast` and `--ease-out`
 * first and the contract's `--ui-*` after, as `choice.ts` and `control.ts` do,
 * so cire's portals need no new mapping and nothing else they render moves.
 * Its pop is one `animation` shorthand on the open panel, not `animate-in`
 * with a duration beside it: `animate-in` sits on the open panel's selector,
 * which outranks a plain class, so a duration set beside it never applied.
 */

export type MenuVariant = "default" | "accent";

/** A group label's job. `eyebrow` leads a group of rows in small caps. */
export type MenuLabelTone = "heading" | "identity" | "eyebrow";

const PANEL = {
  default:
    "base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:z-50 base:min-w-32 base:rounded-ui-md base:border base:p-1 base:shadow-md base:outline-none " +
    `${PANEL_CORNER} base:data-[open]:animate-in base:data-[ending-style]:animate-out base:data-[ending-style]:fade-out-0 base:data-[open]:fade-in-0 base:data-[ending-style]:zoom-out base:data-[open]:zoom-in`,
  accent:
    "base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:z-50 base:min-w-32 base:rounded-ui-md base:border base:p-1.5 " +
    "base:shadow-[var(--elev-2,var(--ui-elev-2))] base:outline-none " +
    `${PANEL_CORNER} base:data-[open]:fade-in-0 base:data-[open]:zoom-in ` +
    "base:motion-safe:data-[open]:[animation:ui-enter_var(--dur-fast,var(--ui-dur-fast))_var(--ease-out,var(--ui-ease-out))_both] " +
    "base:[&[data-ending-style]]:transition-none base:[&[data-ending-style]_*]:transition-none",
} satisfies Readonly<Record<MenuVariant, string>>;

const ROW = {
  default:
    "base:relative base:flex base:cursor-pointer base:select-none base:items-center base:rounded-ui-menu-row base:px-2 base:py-1.5 base:text-ui-base base:outline-none " +
    "base:focus:bg-ui-surface-sunk base:focus:text-ui-ink base:focus:outline-hidden " +
    "base:data-[disabled]:pointer-events-none base:data-[disabled]:opacity-50",
  accent:
    "base:relative base:flex base:w-full base:cursor-pointer base:select-none base:items-center base:gap-4 base:rounded-ui-menu-row base:px-3 base:py-2 " +
    "base:font-ui-body base:text-ui-sm base:text-ui-ink base:no-underline base:outline-none " +
    "base:transition-[color,background-color] base:duration-[var(--dur-fast,var(--ui-dur-fast))] base:ease-[var(--ease-out,var(--ui-ease-out))] " +
    "base:data-[highlighted]:bg-ui-accent/10 base:data-[highlighted]:text-ui-accent-ink " +
    "base:focus-visible:outline-2 base:focus-visible:outline-solid base:focus-visible:-outline-offset-2 base:focus-visible:outline-ui-focus " +
    "base:data-[disabled]:cursor-not-allowed base:data-[disabled]:opacity-50",
} satisfies Readonly<Record<MenuVariant, string>>;

const LABEL_BOX = {
  default: "base:px-2 base:py-1.5 base:text-ui-base",
  accent: "base:px-3 base:py-2 base:font-ui-body base:text-ui-sm",
} satisfies Readonly<Record<MenuVariant, string>>;

const LABEL_TONE = {
  heading: "base:text-ui-ink base:font-semibold",
  identity: "base:text-ui-ink-secondary base:font-normal",
} satisfies Readonly<Record<Exclude<MenuLabelTone, "eyebrow">, string>>;

const EYEBROW = {
  default:
    "base:px-2 base:pt-1.5 base:pb-1 base:text-ui-xs base:tracking-ui-widest base:uppercase base:font-normal base:text-ui-ink-secondary",
  accent:
    "base:px-3 base:pt-2 base:pb-1 base:font-ui-body base:text-ui-xs base:tracking-ui-widest base:uppercase base:font-normal base:text-ui-ink-secondary",
} satisfies Readonly<Record<MenuVariant, string>>;

const SEPARATOR = {
  default:
    "base:bg-ui-hairline base:-mx-1 base:my-1 base:h-px base:border-0 base:forced-colors:border-t",
  accent:
    "base:bg-ui-hairline base:mx-1 base:my-1 base:h-px base:border-0 base:forced-colors:border-t",
} satisfies Readonly<Record<MenuVariant, string>>;

/** The trailing mark on a chosen radio row and a checked check row. */
export const MENU_CHECK_CLASS =
  "base:ml-auto base:inline-flex base:shrink-0 base:items-center base:text-ui-accent-ink";

/** The panel. */
export function menuPanelClass(variant: MenuVariant = "default"): string {
  return PANEL[variant];
}

/** A row: an item, a checkbox item or a radio item. */
export function menuRowClass(variant: MenuVariant = "default"): string {
  return ROW[variant];
}

/** A group label, by the panel's variant and the label's job. */
export function menuLabelClass(
  variant: MenuVariant = "default",
  tone: MenuLabelTone = "heading",
): string {
  return tone === "eyebrow" ? EYEBROW[variant] : `${LABEL_BOX[variant]} ${LABEL_TONE[tone]}`;
}

/** The hairline between groups. */
export function menuSeparatorClass(variant: MenuVariant = "default"): string {
  return SEPARATOR[variant];
}
