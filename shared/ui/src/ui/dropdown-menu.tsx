import type { ComponentProps, JSX } from "@solidjs/web";
import type { Anchor, ChangeDetails } from "@ui-sdk/core";
import {
  createMenuController,
  Menu as SdkMenu,
  MenuCheckboxItem as SdkMenuCheckboxItem,
  MenuContent as SdkMenuContent,
  MenuGroup as SdkMenuGroup,
  MenuGroupLabel as SdkMenuGroupLabel,
  MenuItem as SdkMenuItem,
  MenuItemIndicator as SdkMenuItemIndicator,
  MenuRadioGroup as SdkMenuRadioGroup,
  MenuRadioItem as SdkMenuRadioItem,
  MenuSeparator as SdkMenuSeparator,
  MenuTrigger as SdkMenuTrigger,
  type MenuFinalFocus,
  type MenuOpenChangeReason,
} from "@ui-sdk/solid/menu";
import { clsx } from "clsx";
import {
  createContext,
  createMemo,
  createSignal,
  createUniqueId,
  omit,
  onCleanup,
  onSettled,
  Show,
  untrack,
  useContext,
  type Accessor,
  type ParentComponent,
} from "solid-js";

import {
  MENU_CHECK_CLASS,
  menuLabelClass,
  menuPanelClass,
  menuRowClass,
  menuSeparatorClass,
  type MenuLabelTone,
  type MenuVariant,
} from "./menu-classes";
import { flippedAlign, type PanelAlign, type PanelRect, type PanelSide } from "./panel-placement";
import { portalMount } from "./portal-mount";
import type { PartProps, SafeProps } from "./props";
import { SWITCH_THUMB_CLASS, SWITCH_TRACK_CLASS } from "./switch-classes";

const MenuVariantContext = createContext<MenuVariant>("default");
const useVariant = () => useContext(MenuVariantContext);

const MARKUP = new Set(["innerHTML", "innerText", "textContent"]);

type MenuPartProps<E extends keyof JSX.IntrinsicElements> = Omit<
  PartProps<SafeProps<E>>,
  `prop:${string}`
>;

const ownOrRefused = (...own: string[]) => {
  const kept = new Set(own);
  return (key: string | symbol) =>
    typeof key === "string" && (kept.has(key) || key.startsWith("prop:") || MARKUP.has(key));
};

/** Where focus lands as the menu opens: the panel (`true`), or its first or last usable row. */
type MenuFocus = true | "first" | "last";

/**
 * Where the panel opens against its trigger or `anchor`: a side, alone to
 * centre the panel on that side, or with the end the panel lines up with.
 */
type DropdownMenuPlacement = PanelSide | `${PanelSide}-${"start" | "end"}`;

/** What `onOpenChange` hears: why the menu wants to open or close, in `reason`. */
type DropdownMenuOpenChangeDetails = ChangeDetails<MenuOpenChangeReason>;

interface MenuState {
  isOpen: Accessor<boolean>;
  /** Whether the panel is drawn, which outlasts `isOpen` while it leaves. */
  contentPresent: Accessor<boolean>;
  open: (focus?: MenuFocus) => void;
  close: () => void;
  setPresent: (present: boolean) => void;
  side: () => PanelSide;
  align: () => PanelAlign;
  gutter: () => number;
  shift: () => number | undefined;
  anchor: () => Anchor | undefined;
  trigger: { el?: HTMLElement };
  content: { el?: HTMLElement; finalFocus?: () => MenuFinalFocus | undefined };
}
const MenuStateContext = createContext<MenuState>();

type DropdownMenuProps = {
  /** Whether the menu is open. Pass it with `onOpenChange` to control the menu. */
  open?: boolean;
  /** Whether the menu starts open, when nothing passes `open`. Read once, as the menu mounts. */
  defaultOpen?: boolean;
  /**
   * Runs when the menu asks to open or close, with why in `details.reason`.
   * A controlled menu changes only when its caller passes the new `open`, so
   * a caller refuses a close by not passing it on; an uncontrolled one stays
   * as it is when the caller calls `details.cancel()`.
   */
  onOpenChange?: (open: boolean, details: DropdownMenuOpenChangeDetails) => void;
  /**
   * Runs once the menu has finished opening or closing, after its animation:
   * on every close that finishes, whatever closed the menu, a press outside
   * it included. A close that an open cuts short, before its panel has left,
   * never finishes and runs nothing, so a caller that keys work to the close
   * drops that work when the menu opens (`onOpenChange(true)`), and a menu
   * removed while it closes runs nothing. A close runs
   * it once focus has gone back where `DropdownMenuContent` says (unless
   * `finalFocus` is `"none"`), so focus moved here stays where it is put. It
   * runs before the next frame or event, so a caller that waits a frame for
   * the panel to leave and then opens the menu again hears this close first.
   */
  onOpenChangeComplete?: (open: boolean) => void;
  /**
   * `"pointer"`, the default: a press outside only closes the menu, and the
   * page neither locks its scroll nor goes inert. `false`: a press outside
   * also reaches what it lands on. `true`: the page is locked and inert while
   * the menu is open.
   */
  modal?: boolean | "pointer";
  /** Where the panel opens. Defaults to `"bottom-start"`. */
  placement?: DropdownMenuPlacement;
  /** The gap between the panel and its trigger or anchor, in pixels. Defaults to 0. */
  gutter?: number;
  /** How far the panel slides along its trigger or anchor, in pixels. */
  shift?: number;
  /**
   * What the panel is placed against instead of its trigger: an element, a
   * point `{ x, y }`, or anything with `getBoundingClientRect()`, read again
   * each time the panel is placed.
   */
  anchor?: Anchor;
  children?: JSX.Element;
};

/**
 * The menu's root: UI SDK's menu, presented as a popover at every width. It
 * holds the open state, so a handle (`DropdownMenuHandle`) can open the menu
 * from outside it, a link row can close it, and the panel can tell when it is
 * drawn.
 */
function DropdownMenu(props: DropdownMenuProps) {
  const [held, setHeld] = createSignal(untrack(() => props.defaultOpen ?? false));
  const [present, setPresent] = createSignal(false, { ownedWrite: true });
  const controller = createMenuController();
  const isOpen = () => props.open ?? held();
  const placement = createMemo(() => (props.placement ?? "bottom-start").split("-"));
  let opened: Opened | undefined;
  const change = (open: boolean, details: DropdownMenuOpenChangeDetails) => {
    props.onOpenChange?.(open, details);
    if (details.canceled) return;
    if (open) opened = { before: focusedNow(), byTrigger: details.reason !== "imperative" };
    else if (details.reason === "focus-out") giveFocusBack(state, opened);
    setHeld(open);
  };
  const state: MenuState = {
    isOpen,
    contentPresent: present,
    open: (focus = true) => {
      void controller.open({ focus: focus === true ? "popup" : focus });
    },
    close: () => {
      controller.close();
    },
    setPresent,
    side: () => placement()[0] as PanelSide,
    align: () => (placement()[1] ?? "center") as PanelAlign,
    gutter: () => props.gutter ?? 0,
    shift: () => props.shift,
    anchor: () => props.anchor,
    trigger: {},
    content: {},
  };
  let removed = false;
  onCleanup(() => {
    removed = true;
  });
  const complete = (open: boolean) => {
    if (open) {
      props.onOpenChangeComplete?.(true);
      return;
    }
    const from = opened;
    // WARNING: two microtasks, so this runs after the focus return UI SDK queues once this returns.
    queueMicrotask(() =>
      queueMicrotask(() => {
        if (removed) return;
        if (!isOpen()) giveFocusBack(state, from);
        props.onOpenChangeComplete?.(false);
      }),
    );
  };
  return (
    <MenuStateContext value={state}>
      <SdkMenu
        open={isOpen()}
        onOpenChange={change}
        onOpenChangeComplete={complete}
        modal={props.modal ?? "pointer"}
        presentation="popover"
        controller={controller}
      >
        {props.children}
      </SdkMenu>
    </MenuStateContext>
  );
}

type Opened = { before?: HTMLElement; byTrigger: boolean };

function focusedNow(): HTMLElement | undefined {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : undefined;
}

function focusTargetOf(setting: MenuFinalFocus | undefined): HTMLElement | null | undefined {
  if (setting === undefined || setting === "trigger" || setting === "none") return undefined;
  if (typeof setting === "function") return setting();
  return typeof setting === "string" ? document.querySelector<HTMLElement>(setting) : setting;
}

function giveFocusBack(state: MenuState, opened: Opened | undefined) {
  const active = document.activeElement;
  const panel = state.content.el;
  const lost =
    !active ||
    active === document.body ||
    !active.isConnected ||
    (panel !== undefined && panel.contains(active));
  if (!lost) return;
  const setting = state.content.finalFocus?.();
  if (setting === "none") return;
  const trigger = state.trigger.el;
  const before = opened?.before;
  const chain = [
    focusTargetOf(setting),
    ...(opened?.byTrigger === false ? [before, trigger] : [trigger, before]),
  ];
  for (const el of chain) {
    if (!el?.isConnected || el.closest("[inert]") || panel?.contains(el)) continue;
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
}

function PanelPresence(props: {
  state: MenuState;
  onPanel: (panel: HTMLElement | undefined) => void;
}) {
  onSettled(() => {
    props.state.setPresent(true);
    props.onPanel(props.state.content.el);
    return () => {
      props.onPanel(undefined);
      props.state.setPresent(false);
    };
  });
  return null;
}

const MENU_ROW = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

const usable = (row: Element) => !row.hasAttribute("data-disabled");

const rendered = (el: Element) =>
  !el.closest("[inert]") &&
  (typeof el.checkVisibility === "function"
    ? el.checkVisibility({ visibilityProperty: true })
    : !el.closest("[hidden]"));

function rowsOf(panel: HTMLElement): HTMLElement[] {
  const rows = [...panel.querySelectorAll<HTMLElement>(MENU_ROW)].filter(
    (row) => row.closest('[role="menu"]') === panel,
  );
  return rendered(panel) ? rows.filter(rendered) : rows;
}

function currentOf(rows: HTMLElement[]): number {
  const at = rows.indexOf(document.activeElement as HTMLElement);
  return at === -1 ? rows.findIndex((row) => row.hasAttribute("data-highlighted")) : at;
}

function reach(row: HTMLElement) {
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest" });
}

type Move = 1 | -1 | "first" | "last";

function moveFor(key: string): Move | undefined {
  switch (key) {
    case "ArrowDown":
      return 1;
    case "ArrowUp":
      return -1;
    case "Home":
    case "PageUp":
      return "first";
    case "End":
    case "PageDown":
      return "last";
    default:
      return undefined;
  }
}

function rowFor(panel: HTMLElement, move: Move): HTMLElement | undefined {
  const rows = rowsOf(panel);
  const by = move === 1 || move === "first" ? 1 : -1;
  const at = typeof move === "string" ? -1 : currentOf(rows);
  const from = at === -1 ? (by === 1 ? -1 : rows.length) : at;
  for (let step = 1; step <= rows.length; step++) {
    const row = rows[(from + by * step + rows.length * 2) % rows.length];
    if (row && usable(row)) return row;
  }
  return undefined;
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

function textOf(el: Element): string {
  if (el.getAttribute("aria-hidden") === "true") return "";
  let text = "";
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child instanceof Element) {
      if (!child.hasAttribute("hidden")) text += textOf(child);
    } else if (child.nodeType === Node.TEXT_NODE) {
      text += child.nodeValue ?? "";
    }
  }
  return text;
}

function labelOf(row: Element): string {
  return textOf(row).replace(/\s+/g, " ").trim() || (row.getAttribute("aria-label") ?? "");
}

const TYPEAHEAD_WAIT = 500;

type Found = HTMLElement | "blocked" | undefined;

function createRowSearch() {
  let query = "";
  let last = "";
  let stepping = false;
  let claimed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    query = "";
    last = "";
    stepping = false;
    claimed = false;
    clearTimeout(timer);
  };
  const scan = (rows: HTMLElement[], prefix: string, start: number): Found => {
    let blocked = false;
    for (let step = 0; step < rows.length; step++) {
      const row = rows[(((start + step) % rows.length) + rows.length) % rows.length];
      if (!row || !fold(labelOf(row)).startsWith(prefix)) continue;
      if (usable(row)) return row;
      blocked = true;
    }
    return blocked ? "blocked" : undefined;
  };
  const startOf = (at: number, typed: string) => (typed.length === 1 ? at + 1 : Math.max(at, 0));
  const search = (rows: HTMLElement[], at: number, char: string): Found => {
    if (!stepping) return scan(rows, query, startOf(at, query));
    const whole = scan(rows, query, Math.max(at, 0));
    if (whole instanceof HTMLElement) return whole;
    return scan(rows, char, startOf(at, char)) ?? whole;
  };
  const find = (key: string, rows: HTMLElement[], at: number) => {
    clearTimeout(timer);
    timer = setTimeout(reset, TYPEAHEAD_WAIT);
    const char = fold(key).trim() || key;
    stepping = char === last && (stepping || query.length === 1);
    last = char;
    query += char;
    const found = search(rows, at, char);
    if (found) claimed = true;
    return found;
  };
  return { find, reset, active: () => query.length > 0, claimed: () => claimed };
}

function rectOf(anchor: Anchor): PanelRect {
  return "getBoundingClientRect" in anchor
    ? anchor.getBoundingClientRect()
    : { x: anchor.x, y: anchor.y, width: 0, height: 0 };
}

const DROPDOWN_MENU_TRIGGER_TREATMENT = {
  bare: "",
  pill:
    "base:cursor-pointer base:rounded-ui-pill base:outline-none " +
    "base:focus-visible:ring-2 base:focus-visible:ring-ui-focus base:focus-visible:ring-offset-2 base:focus-visible:outline-hidden",
} satisfies Readonly<Record<"bare" | "pill", string>>;

type DropdownMenuTriggerProps = Omit<
  ComponentProps<typeof SdkMenuTrigger>,
  | "class"
  | "innerHTML"
  | "innerText"
  | "textContent"
  | "controller"
  | "payload"
  | "shortcut"
  | `prop:${string}`
> & {
  /** `pill` rounds the trigger and rings it for the keyboard; `bare`, the default, adds nothing. */
  treatment?: keyof typeof DROPDOWN_MENU_TRIGGER_TREATMENT;
  class?: string;
};

/**
 * The button that opens the menu: a native `<button type="button">`, unless
 * `render` draws it as another element, such as a `Button`, by spreading the
 * attributes it is given.
 */
function DropdownMenuTrigger(props: DropdownMenuTriggerProps) {
  const state = useContext(MenuStateContext);
  const others = omit(props, ownOrRefused("class", "treatment", "ref"));
  return (
    <SdkMenuTrigger
      ref={[
        (el: HTMLElement) => {
          state.trigger.el = el;
        },
        props.ref,
      ]}
      class={clsx(DROPDOWN_MENU_TRIGGER_TREATMENT[props.treatment ?? "bare"], props.class)}
      {...others}
    />
  );
}

type DropdownMenuContentProps = Omit<MenuPartProps<"div">, "onKeyDown" | "onFocusIn"> & {
  /** Runs before the menu's own keys; `event.preventDefault()` stops them. */
  onKeyDown?: JSX.EventHandler<HTMLDivElement, KeyboardEvent>;
  /** Runs before the menu moves focus off a disabled row it opened onto. */
  onFocusIn?: JSX.FocusEventHandler<HTMLDivElement, FocusEvent>;
  /** The look of the panel and everything in it (`menu-classes.ts`). */
  variant?: MenuVariant;
  /** Where the panel renders; `null` leaves it where UI SDK puts it. */
  container?: Element | null;
  /**
   * Where focus goes first when the menu closes, unless Tab closed a menu
   * with a trigger: an element, a function returning one, or a selector.
   * `"trigger"`, the default, goes straight on down the list
   * `DropdownMenuContent` describes; `"none"` leaves focus wherever it falls,
   * the page included.
   */
  finalFocus?: MenuFinalFocus;
};

/**
 * The panel. `variant` sets the look of everything in it (`menu-classes.ts`):
 * `default`, the shared look, or `accent`, cire's portal look. It opens where
 * the root's `placement`, `gutter`, `shift` and `anchor` say, and lines up
 * with the other end of its anchor where its own end would pass the window's
 * 8px margin and the other passes it by less, worked out again on each open.
 *
 * Arrow keys, Home and End move between the rows that are not disabled,
 * wrapping from the last to the first and back, and a menu that opens onto
 * its first or last row lands on the first or last that is not disabled.
 * Typing a row's first letters moves to the next row that is not disabled
 * and starts with them, and stays put when none does.
 *
 * When the menu closes, focus goes to the first still on the page of a list
 * that starts with `finalFocus`. After Escape, a chosen row or a press outside
 * on something that takes no focus, UI SDK walks the list: for a menu its
 * trigger opened, the trigger, what had focus before it opened, where a popup
 * it opened from would send focus, then a nearby control that takes focus; for
 * one a handle opened, what had focus before, where a popup it opened from
 * would send focus, the trigger, then a nearby control. After a press on something outside that could take
 * focus and did not, UI SDK moves none, so the menu walks a shorter list
 * once the close has finished: the trigger and what had focus before, in
 * the same order as UI SDK's, and with neither left focus stays on the page.
 * Tab is the exception: a menu with a trigger sends focus to the trigger, `finalFocus` or not, and Tab moves on from
 * there; a menu with no trigger walks the shorter list at once, so Tab moves
 * on from where it lands. Focus that something else took, such as a field a
 * touch outside focused, stays there, and `finalFocus="none"` leaves focus
 * where it falls.
 *
 * It renders into the last open modal `<dialog>` (`portalMount`), else
 * `<body>`, read as it opens; `container` overrides that, and
 * `container={null}` leaves it where UI SDK puts it.
 */
const DropdownMenuContent: ParentComponent<DropdownMenuContentProps> = (props) => {
  const state = useContext(MenuStateContext);
  const [panel, setPanel] = createSignal<HTMLElement | undefined>(undefined, { ownedWrite: true });
  state.content.finalFocus = () => props.finalFocus;
  const others = omit(
    props,
    ownOrRefused(
      "class",
      "variant",
      "container",
      "finalFocus",
      "children",
      "ref",
      "onKeyDown",
      "onFocusIn",
    ),
  );
  const variant = () => props.variant ?? "default";
  const align = createMemo((was?: PanelAlign): PanelAlign => {
    const wanted = state.align();
    if (!state.isOpen()) return was ?? wanted;
    const anchor = state.anchor() ?? state.trigger.el;
    const el = panel();
    if (wanted === "center" || !anchor || !el?.isConnected) return wanted;
    return flippedAlign(wanted, state.side(), rectOf(anchor), el);
  });
  const container = () =>
    props.container === null
      ? null
      : (props.container ??
        portalMount() ??
        (typeof document === "undefined" ? null : document.body));
  const search = createRowSearch();
  const onKeyDown: JSX.EventHandler<HTMLDivElement, KeyboardEvent> = (event) => {
    props.onKeyDown?.(event);
    const menu = event.currentTarget;
    if (event.defaultPrevented || event.target.closest('[role="menu"]') !== menu) return;
    const move = moveFor(event.key);
    if (move !== undefined) {
      event.preventDefault();
      const row = rowFor(menu, move);
      if (row) reach(row);
      return;
    }
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === " " && !search.active()) return;
    const claimed = search.claimed();
    const rows = rowsOf(menu);
    const found = search.find(event.key, rows, currentOf(rows));
    if (found instanceof HTMLElement) {
      event.preventDefault();
      reach(found);
    } else if (found === "blocked" || (claimed && event.key !== " ")) {
      event.preventDefault();
    } else if (event.key === " ") {
      search.reset();
    }
  };
  const onFocusIn: JSX.FocusEventHandler<HTMLDivElement, FocusEvent> = (event) => {
    props.onFocusIn?.(event);
    const menu = event.currentTarget;
    const row = event.target;
    const from = event.relatedTarget;
    if (from instanceof Node && menu.contains(from)) return;
    search.reset();
    if (!row.matches(MENU_ROW) || usable(row)) return;
    const rows = rowsOf(menu);
    const to = rowFor(menu, row === rows.at(-1) ? "last" : "first");
    if (!to) return;
    queueMicrotask(() => {
      if (document.activeElement === row) to.focus({ preventScroll: true });
    });
  };
  return (
    <SdkMenuContent
      ref={[
        (el: HTMLElement) => {
          state.content.el = el;
        },
        props.ref,
      ]}
      side={state.side()}
      align={align()}
      sideOffset={state.gutter()}
      alignOffset={state.shift()}
      anchor={state.anchor()}
      finalFocus={props.finalFocus}
      container={container()}
      class={clsx(menuPanelClass(variant()), props.class)}
      onKeyDown={onKeyDown}
      onFocusIn={onFocusIn}
      {...others}
    >
      <PanelPresence state={state} onPanel={setPanel} />
      <MenuVariantContext value={variant()}>{props.children}</MenuVariantContext>
    </SdkMenuContent>
  );
};

/** What a row takes beyond its element's own props. */
interface ItemOptions {
  /** Runs when the row is chosen, by a click, Enter or Space. */
  onSelect?: () => void;
  /** The row stays in the menu, marked `data-disabled`, and cannot
   *  be chosen — for a choice that would change nothing right now, rather
   *  than one the reader may never make. The arrow keys pass over it. */
  disabled?: boolean;
  /** Whether choosing the row closes the menu. A plain row's does; a check or radio row's does not. */
  closeOnSelect?: boolean;
  class?: string;
  children?: JSX.Element;
}

/**
 * One choice: a `div` by default, or with `as="a"` a real anchor that takes
 * `href`, `target`, `rel` and `download`. A navigation is an `<a>`, so it gets
 * a middle-click, "copy link address" and the browser's preview of where it
 * goes.
 *
 * A link is followed by the browser, never by script, so the menu waits for
 * the link's own click before it closes, and closes a task after it: an anchor
 * taken out of the document during its click goes nowhere. Every way of
 * choosing it ends in that click — a mouse, a tap (whose click can arrive well
 * after the finger lifts), Enter, and Space, which the menu answers with a
 * click because a link alone ignores Space. Disabled, it keeps no `href`, so
 * nothing follows it.
 *
 * It follows only an address a menu may lead to: a web page, a path or
 * fragment on this site, `mailto:` or `tel:`. Any other — `javascript:`,
 * `data:` — leaves the row with no `href`, as a disabled row has: a menu link
 * never carries a script or data URL, whatever its caller passed.
 *
 * A link that opens another tab or window — any `target` but `_self`,
 * `_parent` and `_top` — gets `noopener noreferrer` added to whatever `rel`
 * its caller gives, and loses an `opener`: the page it opens learns neither
 * this window nor the address it came from.
 */
type DropdownMenuItemProps =
  | (Omit<MenuPartProps<"div">, keyof ItemOptions> & ItemOptions & { as?: "div" })
  | (Omit<
      MenuPartProps<"a">,
      keyof ItemOptions | "onClick" | "onKeyDown" | "href" | "target" | "rel"
    > &
      Omit<ItemOptions, "closeOnSelect"> & {
        as: "a";
        href?: string;
        target?: string;
        rel?: string;
      });

type LinkItemProps = Extract<DropdownMenuItemProps, { as: "a" }>;

type SdkItemProps = ComponentProps<typeof SdkMenuItem>;

function DropdownMenuItem(props: DropdownMenuItemProps) {
  const variant = useVariant();
  const others = omit(props, ownOrRefused("as", "class", "onSelect"));
  return (
    <Show
      when={props.as === "a"}
      fallback={
        <SdkMenuItem
          {...(others as SdkItemProps)}
          class={clsx(menuRowClass(variant), props.class)}
          onSelect={() => {
            props.onSelect?.();
          }}
        />
      }
    >
      <LinkItem {...(props as LinkItemProps)} />
    </Show>
  );
}

const FOLLOWABLE = new Set(["http:", "https:", "mailto:", "tel:"]);

function followable(href: string | undefined): string | undefined {
  if (href === undefined) return undefined;
  try {
    const base = typeof document === "undefined" ? "https://localhost/" : document.baseURI;
    return FOLLOWABLE.has(new URL(href, base).protocol) ? href : undefined;
  } catch {
    return undefined;
  }
}

const SAME_CONTEXT = new Set(["", "_self", "_parent", "_top"]);

function relFor(target: string | undefined, rel: string | undefined): string | undefined {
  const tokens = (rel ?? "").split(/\s+/).filter(Boolean);
  if (target === undefined || SAME_CONTEXT.has(target.toLowerCase())) {
    return tokens.length > 0 ? tokens.join(" ") : undefined;
  }
  const kept = tokens.filter((token) => token.toLowerCase() !== "opener");
  for (const cut of ["noopener", "noreferrer"]) {
    if (!kept.some((token) => token.toLowerCase() === cut)) kept.push(cut);
  }
  return kept.join(" ");
}

const linkOwn = ownOrRefused("as", "class", "disabled", "onSelect");

const LINK_ADDRESS = new Set(["href", "target", "rel"]);

const linkOwns = (key: string | symbol) =>
  linkOwn(key) || (typeof key === "string" && LINK_ADDRESS.has(key.toLowerCase()));

function LinkItem(props: LinkItemProps) {
  const variant = useVariant();
  const state = useContext(MenuStateContext);
  const others = omit(props, linkOwns);
  return (
    <SdkMenuItem
      {...(others as SdkItemProps)}
      class={clsx(menuRowClass(variant), props.class)}
      disabled={props.disabled}
      closeOnSelect={false}
      onSelect={() => {
        props.onSelect?.();
      }}
      onClick={() => {
        if (!props.disabled) setTimeout(() => state.close(), 0);
      }}
      render={(attrs) => (
        <a
          {...attrs}
          href={props.disabled ? undefined : followable(props.href)}
          target={props.target}
          rel={relFor(props.target, props.rel)}
        >
          {attrs.children}
        </a>
      )}
    />
  );
}

function CheckMark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="base:size-3.5"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

type DropdownMenuCheckboxItemProps = Omit<MenuPartProps<"div">, "onChange" | keyof ItemOptions> &
  Omit<ItemOptions, "onSelect"> & {
    checked: boolean;
    onChange?: (checked: boolean) => void;
    indicator?: "check" | "switch";
    /** Names the row to the menu; one is made up when none is given. */
    value?: string;
  };

/**
 * A row that is on or off. `indicator` is how it says so: `check`, the default,
 * a trailing check while on; `switch`, the shared `Switch`'s own track and
 * thumb, drawn for the eye alone — the row carries the state
 * (`menuitemcheckbox`, `aria-checked`). It stays open when chosen unless
 * `closeOnSelect` says otherwise, so a setting can be tried and tried again.
 */
const DropdownMenuCheckboxItem: ParentComponent<DropdownMenuCheckboxItemProps> = (props) => {
  const variant = useVariant();
  const made = createUniqueId();
  const others = omit(
    props,
    ownOrRefused("class", "children", "indicator", "checked", "onChange", "value"),
  );
  const on = () => (props.checked ? "" : undefined);
  return (
    <SdkMenuCheckboxItem
      {...(others as ComponentProps<typeof SdkMenuCheckboxItem>)}
      class={clsx(menuRowClass(variant), props.class)}
      value={props.value ?? made}
      checked={props.checked}
      onCheckedChange={(checked) => props.onChange?.(checked)}
    >
      {props.children}
      {props.indicator === "switch" ? (
        <span
          aria-hidden="true"
          data-menu-switch=""
          data-checked={on()}
          class={clsx(MENU_CHECK_CLASS, SWITCH_TRACK_CLASS)}
        >
          <span data-checked={on()} class={SWITCH_THUMB_CLASS} />
        </span>
      ) : (
        <SdkMenuItemIndicator data-menu-check="" class={MENU_CHECK_CLASS}>
          <CheckMark />
        </SdkMenuItemIndicator>
      )}
    </SdkMenuCheckboxItem>
  );
};

/** One choice of several. The chosen row carries a trailing check. */
const DropdownMenuRadioGroup: ParentComponent<{
  value: string;
  onChange?: (value: string) => void;
}> = (props) => (
  <SdkMenuRadioGroup value={props.value} onValueChange={(value) => props.onChange?.(value)}>
    {props.children}
  </SdkMenuRadioGroup>
);

/** One row of a `DropdownMenuRadioGroup`; choosing it makes `value` the group's. */
const DropdownMenuRadioItem: ParentComponent<
  Omit<MenuPartProps<"div">, keyof ItemOptions> & Omit<ItemOptions, "onSelect"> & { value: string }
> = (props) => {
  const variant = useVariant();
  const others = omit(props, ownOrRefused("class", "children"));
  return (
    <SdkMenuRadioItem
      {...(others as ComponentProps<typeof SdkMenuRadioItem>)}
      class={clsx(menuRowClass(variant), props.class)}
    >
      {props.children}
      <SdkMenuItemIndicator data-menu-check="" class={MENU_CHECK_CLASS}>
        <CheckMark />
      </SdkMenuItemIndicator>
    </SdkMenuRadioItem>
  );
};

/**
 * A group's label, a `span` that names its group. Three jobs:
 *
 * - `heading` names a group of items and leads the menu — semibold, full ink.
 * - `identity` is the block at the top of an account menu that says *who you
 *   are signed in as*: context rather than a heading, so it recedes.
 * - `eyebrow` leads a group of rows in small caps, in the secondary ink.
 */
const DropdownMenuLabel: ParentComponent<MenuPartProps<"span"> & { tone?: MenuLabelTone }> = (
  props,
) => {
  const variant = useVariant();
  const others = omit(props, ownOrRefused("class", "tone"));
  return (
    <SdkMenuGroupLabel
      {...(others as ComponentProps<typeof SdkMenuGroupLabel>)}
      class={clsx(menuLabelClass(variant, props.tone ?? "heading"), props.class)}
      render={(attrs) => <span {...attrs} />}
    />
  );
};

/** The hairline between groups. */
const DropdownMenuSeparator: ParentComponent<MenuPartProps<"div">> = (props) => {
  const variant = useVariant();
  const others = omit(props, ownOrRefused("class"));
  return (
    <SdkMenuSeparator
      {...(others as ComponentProps<typeof SdkMenuSeparator>)}
      class={clsx(menuSeparatorClass(variant), props.class)}
    />
  );
};

/** The menu a `DropdownMenu` root holds, as {@link DropdownMenuHandle} hands it out. */
type DropdownMenuHandleValue = Pick<MenuState, "isOpen" | "contentPresent" | "open" | "close">;

/**
 * Hands out the menu its `DropdownMenu` root holds, from inside it. For one
 * menu shared by a list of plain buttons (`wiki/shared/component-library.md`
 * §One popup for a list): the buttons call its `open("first")`,
 * `open("last")` or `open(true)`, as the menu's own trigger does, so focus
 * lands where a keyboard user expects — on the first or last row that is not
 * disabled, or on the panel. `contentPresent` says whether the panel is still
 * drawn, which outlasts `isOpen` while it leaves.
 */
function DropdownMenuHandle(props: { ref: (menu: DropdownMenuHandleValue) => void }) {
  const state = useContext(MenuStateContext);
  props.ref({
    isOpen: state.isOpen,
    contentPresent: state.contentPresent,
    open: state.open,
    close: state.close,
  });
  return null;
}

/** A group of rows, which a label names. Takes no markup props (`props.ts`). */
const DropdownMenuGroup: ParentComponent<MenuPartProps<"div">> = (props) => (
  <SdkMenuGroup {...(omit(props, ownOrRefused()) as ComponentProps<typeof SdkMenuGroup>)} />
);

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuGroup,
  DropdownMenuHandle,
};
export type {
  DropdownMenuProps,
  DropdownMenuTriggerProps,
  DropdownMenuContentProps,
  DropdownMenuPlacement,
  DropdownMenuOpenChangeDetails,
  DropdownMenuHandleValue,
  DropdownMenuItemProps,
};
