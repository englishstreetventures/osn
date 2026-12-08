import {
  DropdownMenu as KobalteDropdownMenu,
  type DropdownMenuContentOptions,
  type DropdownMenuRootProps,
} from "@kobalte/core/dropdown-menu";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import type { JSX, ValidComponent } from "@solidjs/web";
import { clsx } from "clsx";
import {
  createContext,
  createMemo,
  createSignal,
  omit,
  onSettled,
  Show,
  useContext,
  type Accessor,
  type ParentComponent,
} from "solid-js";

import { createExitHold, ExitHoldContext, useExitPart } from "./exit-hold";
import {
  MENU_CHECK_CLASS,
  menuLabelClass,
  menuPanelClass,
  menuRowClass,
  menuSeparatorClass,
  type MenuLabelTone,
  type MenuVariant,
} from "./menu-classes";
import { portalMount } from "./portal-mount";
import type { PartProps, SafeProps } from "./props";
import { SWITCH_THUMB_CLASS, SWITCH_TRACK_CLASS } from "./switch-classes";

/**
 * The panel's variant, read by every row, label and separator inside it, so a
 * menu has one look and a call site sets it once, on the panel.
 */
const MenuVariantContext = createContext<MenuVariant>("default");
const useVariant = () => useContext(MenuVariantContext);

/** Where focus lands as the menu opens: the panel (`true`), or its first or last row. */
type MenuFocus = true | "first" | "last";

/**
 * The menu's open state. The root holds it, rather than Kobalte, so a handle
 * can open the menu from outside it, a link row can close it, and the panel can
 * tell when it is drawn: Kobalte keeps its own menu state to itself.
 */
interface MenuState {
  isOpen: Accessor<boolean>;
  /** Whether the panel is drawn, which outlasts `isOpen` while it leaves. */
  contentPresent: Accessor<boolean>;
  open: (focus?: MenuFocus) => void;
  close: () => void;
  /** The row a handle asked to land on as it opened the menu, handed out once. */
  takeFocus: () => MenuFocus | undefined;
  /** Whether a handle asked for a row that has not been handed out yet. */
  asksForRow: () => boolean;
  setPresent: (present: boolean) => void;
}
const MenuStateContext = createContext<MenuState>();

/**
 * The menu's root: Kobalte's, with the open state held here (`MenuState`), and
 * the panel kept drawn while it leaves (`exit-hold.ts`). It takes Kobalte's
 * root props, `open` and `onOpenChange` among them, as Kobalte's root does.
 */
function DropdownMenu(props: DropdownMenuRootProps) {
  const [held, setHeld] = createSignal(() => props.defaultOpen ?? false);
  // Written by the panel as it mounts and as it goes, its cleanup included.
  const [present, setPresent] = createSignal(false, { ownedWrite: true });
  const isOpen = () => props.open ?? held();
  let focus: MenuFocus | undefined;
  const change = (open: boolean) => {
    if (!open) focus = undefined;
    setHeld(open);
    props.onOpenChange?.(open);
  };
  const state: MenuState = {
    isOpen,
    contentPresent: present,
    open: (to = true) => {
      focus = to;
      if (!isOpen()) change(true);
    },
    close: () => {
      if (isOpen()) change(false);
    },
    asksForRow: () => focus === "first" || focus === "last",
    takeFocus: () => {
      const to = focus;
      focus = undefined;
      return to;
    },
    setPresent,
  };
  const exit = createExitHold(isOpen);
  const others = omit(props, "open", "defaultOpen", "onOpenChange", "forceMount", "children");
  return (
    <MenuStateContext value={state}>
      <ExitHoldContext value={exit}>
        <KobalteDropdownMenu
          {...others}
          open={isOpen()}
          onOpenChange={change}
          forceMount={props.forceMount === true || exit.mounted()}
        >
          {props.children}
        </KobalteDropdownMenu>
      </ExitHoldContext>
    </MenuStateContext>
  );
}

/** Marks the panel drawn while it is mounted. Renders nothing. */
function PanelPresence(props: { state: MenuState }) {
  onSettled(() => {
    props.state.setPresent(true);
    return () => props.state.setPresent(false);
  });
  return null;
}

/** A row Kobalte draws in a menu: a plain, checkbox or radio item. */
const MENU_ROW = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

/**
 * Moves focus from the panel onto its first or last enabled row, when a handle
 * opened the menu asking for one. Kobalte focuses the panel itself as a menu it
 * did not open appears; this runs as that focus lands.
 */
function landOnRow(panel: HTMLElement, focus: MenuFocus | undefined) {
  if (focus !== "first" && focus !== "last") return;
  const rows = [...panel.querySelectorAll<HTMLElement>(MENU_ROW)].filter(
    (row) => !row.hasAttribute("data-disabled") && row.closest('[role="menu"]') === panel,
  );
  (focus === "first" ? rows[0] : rows[rows.length - 1])?.focus();
}

/**
 * What opens the menu.
 *
 * `treatment` exists for the trigger that *is* the control rather than a wrapper
 * around one. `<DropdownMenuTrigger as={Button}>` needs nothing here — the
 * button brings its own radius and focus ring — but an avatar-as-trigger has
 * neither, and a keyboard user landing on it sees nothing at all. `bare` is
 * therefore the default, so the `as={Button}` spelling is untouched.
 *
 * The ring and the radius are one choice rather than two because they cannot
 * disagree: a rectangular focus ring drawn around a circular avatar is the
 * defect, not a variation on it. The ring is a shadow, which a contrast theme
 * drops, so the outline is hidden only while the ring shows and the theme
 * paints it in the ring's place.
 */
const DROPDOWN_MENU_TRIGGER_TREATMENT = {
  bare: "",
  pill:
    "base:cursor-pointer base:rounded-ui-pill base:outline-none " +
    "base:focus-visible:ring-2 base:focus-visible:ring-ui-focus base:focus-visible:ring-offset-2 base:focus-visible:outline-hidden",
} satisfies Readonly<Record<"bare" | "pill", string>>;

/**
 * The trigger's own props. The three that write markup over its children are
 * `never` (`props.ts`): overriding them, rather than omitting them, keeps
 * `as`'s element type inferred from the call site.
 */
type DropdownMenuTriggerProps<T extends ValidComponent = "button"> = PolymorphicProps<
  T,
  {
    treatment?: keyof typeof DROPDOWN_MENU_TRIGGER_TREATMENT;
    class?: string;
    children?: JSX.Element;
    innerHTML?: never;
    innerText?: never;
    textContent?: never;
  }
>;

function DropdownMenuTrigger<T extends ValidComponent = "button">(
  props: DropdownMenuTriggerProps<T>,
) {
  const own = props as DropdownMenuTriggerProps;
  const others = omit(own, "class", "treatment");
  return (
    <KobalteDropdownMenu.Trigger
      class={clsx(DROPDOWN_MENU_TRIGGER_TREATMENT[own.treatment ?? "bare"], own.class)}
      // Kobalte's part types disagree with Solid's own on `type`, `disabled`, `id`
      // and `style` (Solid's also take `false` or `""`); the props are the
      // element's, so they pass as they are.
      {...(others as object)}
    />
  );
}

/**
 * The panel. `variant` sets the look of everything in it (`menu-classes.ts`):
 * `default`, the shared look, or `accent`, cire's portal look.
 * `onCloseAutoFocus` is Kobalte's: where focus goes as the menu closes, for a
 * menu opened by something other than its own trigger.
 *
 * With a modal dialog open it portals into it, as `PopoverContent` does
 * (`portal-mount.ts`): portalled to `<body>`, a menu opened inside `Modal`
 * would paint under the dialog and take no click. There it also carries
 * `data-kb-top-layer`, which keeps it out of the walk that hides everything
 * outside a modal from a screen reader. With no modal open it portals to
 * `<body>` with no such mark, as it always did: Kobalte reads the mark outside
 * modals too (a press inside a marked panel never counts as outside another
 * open layer), so carrying it everywhere would change every other menu.
 */
const DropdownMenuContent: ParentComponent<
  PartProps<SafeProps<"div">> &
    Pick<DropdownMenuContentOptions, "onCloseAutoFocus"> & { variant?: MenuVariant }
> = (props) => {
  const others = omit(props, "class", "variant", "children", "onFocusIn", "ref");
  const ref = useExitPart<HTMLDivElement>(props.ref);
  const variant = () => props.variant ?? "default";
  const state = useContext(MenuStateContext);
  // The mount is found as the menu opens, not as it first renders, since a
  // modal may have opened since, and kept while the menu closes. Found once
  // per opening, so the portal and the panel's mark agree without a second
  // look through the document.
  const modal = createMemo<HTMLElement | undefined>((prev) =>
    state.isOpen() ? portalMount() : prev,
  );
  const onFocusIn = (event: FocusEvent & { currentTarget: HTMLDivElement; target: Element }) => {
    if (event.target === event.currentTarget) landOnRow(event.currentTarget, state.takeFocus());
    if (typeof props.onFocusIn === "function") props.onFocusIn(event);
  };
  // A modal menu's focus trap focuses the panel a frame after it opens, and
  // Kobalte focuses the panel or a row a task after it opens, in either
  // order. A row that has focus when the trap comes keeps it. Asked for a row
  // by a handle, the trap leaves focus to Kobalte, whose focus on the panel
  // lands on the row (`onFocusIn`).
  const onOpenAutoFocus = (event: Event) => {
    const panel = event.currentTarget;
    const active = document.activeElement;
    const inside = panel instanceof Element && active !== panel && panel.contains(active);
    if (inside || state.asksForRow()) event.preventDefault();
  };
  return (
    <KobalteDropdownMenu.Portal mount={modal()}>
      <KobalteDropdownMenu.Content
        ref={ref}
        class={clsx(menuPanelClass(variant()), props.class)}
        data-kb-top-layer={modal() ? "" : undefined}
        onFocusIn={onFocusIn}
        onOpenAutoFocus={onOpenAutoFocus}
        {...others}
      >
        <PanelPresence state={state} />
        <MenuVariantContext value={variant()}>{props.children}</MenuVariantContext>
      </KobalteDropdownMenu.Content>
    </KobalteDropdownMenu.Portal>
  );
};

/** What a row takes beyond its element's own props. */
interface ItemOptions {
  /** Kobalte's: runs when the row is chosen, by a click, Enter or Space. */
  onSelect?: () => void;
  /** Kobalte's: the row stays in the menu, marked `data-disabled`, and cannot
   *  be chosen — for a choice that would change nothing right now, rather
   *  than one the reader may never make. */
  disabled?: boolean;
  /** Whether choosing the row closes the menu. Kobalte's default: it does. */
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
 * after the finger lifts, where the menu's own close-on-select would already
 * have removed it), Enter, and Space, which the link answers with a click
 * because a link alone ignores Space. Disabled, it keeps no `href`, so nothing
 * follows it.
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
  | (Omit<PartProps<SafeProps<"div">>, keyof ItemOptions> & ItemOptions & { as?: "div" })
  | (Omit<
      PartProps<SafeProps<"a">>,
      keyof ItemOptions | "onClick" | "onKeyDown" | "href" | "target" | "rel"
    > &
      Omit<ItemOptions, "closeOnSelect"> & {
        as: "a";
        href?: string;
        target?: string;
        rel?: string;
      });

type LinkItemProps = Extract<DropdownMenuItemProps, { as: "a" }>;

function DropdownMenuItem(props: DropdownMenuItemProps) {
  const variant = useVariant();
  const others = omit(props, "class", "onSelect");
  return (
    <Show
      when={props.as === "a"}
      fallback={
        <KobalteDropdownMenu.Item
          class={clsx(menuRowClass(variant), props.class)}
          onSelect={props.onSelect}
          {...(others as Omit<PartProps<SafeProps<"div">>, keyof ItemOptions> & ItemOptions)}
        />
      }
    >
      <LinkItem {...(others as LinkItemProps)} class={props.class} onSelect={props.onSelect} />
    </Show>
  );
}

/** The schemes a menu link may follow. A relative address resolves to the page's own. */
const FOLLOWABLE = new Set(["http:", "https:", "mailto:", "tel:"]);

/** `href` when a menu link may follow it, else nothing. */
function followable(href: string | undefined): string | undefined {
  if (href === undefined) return undefined;
  try {
    const base = typeof document === "undefined" ? "https://localhost/" : document.baseURI;
    return FOLLOWABLE.has(new URL(href, base).protocol) ? href : undefined;
  } catch {
    return undefined;
  }
}

/** The targets that keep the link in this browsing context. */
const SAME_CONTEXT = new Set(["", "_self", "_parent", "_top"]);

/**
 * The caller's `rel`, with `noopener` and `noreferrer` added and `opener`
 * dropped when the link opens another browsing context.
 */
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

function LinkItem(props: LinkItemProps) {
  const variant = useVariant();
  const state = useContext(MenuStateContext);
  const others = omit(props, "class", "href", "rel", "target", "disabled");
  return (
    <KobalteDropdownMenu.Item
      {...(others as Omit<PartProps<SafeProps<"div">>, keyof ItemOptions> & ItemOptions)}
      as="a"
      class={clsx(menuRowClass(variant), props.class)}
      href={props.disabled ? undefined : followable(props.href)}
      target={props.target}
      rel={relFor(props.target, props.rel)}
      disabled={props.disabled}
      closeOnSelect={false}
      onClick={() => {
        if (!props.disabled) setTimeout(() => state.close(), 0);
      }}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== " " || event.repeat || props.disabled) return;
        event.preventDefault();
        (event.currentTarget as HTMLAnchorElement).click();
      }}
    />
  );
}

/** The trailing check on a chosen row, in the accent's readable ink. */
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

/**
 * A row that is on or off. `indicator` is how it says so: `check`, the default,
 * a trailing check while on; `switch`, the shared `Switch`'s own track and
 * thumb, drawn for the eye alone — the row carries the state
 * (`menuitemcheckbox`, `aria-checked`). It stays open when chosen unless
 * `closeOnSelect` says otherwise, so a setting can be tried and tried again.
 */
const DropdownMenuCheckboxItem: ParentComponent<
  Omit<PartProps<SafeProps<"div">>, "onChange" | keyof ItemOptions> &
    Omit<ItemOptions, "onSelect"> & {
      checked: boolean;
      onChange?: (checked: boolean) => void;
      indicator?: "check" | "switch";
    }
> = (props) => {
  const variant = useVariant();
  const others = omit(props, "class", "children", "indicator", "checked");
  const on = () => (props.checked ? "" : undefined);
  return (
    <KobalteDropdownMenu.CheckboxItem
      class={clsx(menuRowClass(variant), props.class)}
      checked={props.checked}
      {...others}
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
        <KobalteDropdownMenu.ItemIndicator data-menu-check="" class={MENU_CHECK_CLASS}>
          <CheckMark />
        </KobalteDropdownMenu.ItemIndicator>
      )}
    </KobalteDropdownMenu.CheckboxItem>
  );
};

/** One choice of several. The chosen row carries a trailing check. */
const DropdownMenuRadioGroup: ParentComponent<{
  value: string;
  onChange?: (value: string) => void;
}> = (props) => (
  <KobalteDropdownMenu.RadioGroup value={props.value} onChange={props.onChange}>
    {props.children}
  </KobalteDropdownMenu.RadioGroup>
);

const DropdownMenuRadioItem: ParentComponent<
  Omit<PartProps<SafeProps<"div">>, keyof ItemOptions> &
    Omit<ItemOptions, "onSelect"> & { value: string }
> = (props) => {
  const variant = useVariant();
  const others = omit(props, "class", "children");
  return (
    <KobalteDropdownMenu.RadioItem class={clsx(menuRowClass(variant), props.class)} {...others}>
      {props.children}
      <KobalteDropdownMenu.ItemIndicator data-menu-check="" class={MENU_CHECK_CLASS}>
        <CheckMark />
      </KobalteDropdownMenu.ItemIndicator>
    </KobalteDropdownMenu.RadioItem>
  );
};

/**
 * A group's label. Three jobs:
 *
 * - `heading` names a group of items and leads the menu — semibold, full ink.
 * - `identity` is the block at the top of an account menu that says *who you
 *   are signed in as*: context rather than a heading, so it recedes.
 * - `eyebrow` leads a group of rows in small caps, in the secondary ink.
 */
const DropdownMenuLabel: ParentComponent<
  PartProps<SafeProps<"span">> & { tone?: MenuLabelTone }
> = (props) => {
  const variant = useVariant();
  const others = omit(props, "class", "tone");
  return (
    <KobalteDropdownMenu.GroupLabel
      class={clsx(menuLabelClass(variant, props.tone ?? "heading"), props.class)}
      {...others}
    />
  );
};

const DropdownMenuSeparator: ParentComponent<PartProps<SafeProps<"hr">>> = (props) => {
  const variant = useVariant();
  const others = omit(props, "class");
  return (
    <KobalteDropdownMenu.Separator
      class={clsx(menuSeparatorClass(variant), props.class)}
      {...others}
    />
  );
};

/** The menu a `DropdownMenu` root holds, as {@link DropdownMenuHandle} hands it out. */
type DropdownMenuHandleValue = Pick<MenuState, "isOpen" | "contentPresent" | "open" | "close">;

/**
 * Hands out the menu its `DropdownMenu` root holds, from inside it. For one
 * menu shared by a list of plain buttons (`wiki/shared/component-library.md`
 * §One popup for a list): the buttons call its `open("first")`,
 * `open("last")` or `open(true)`, as Kobalte's own trigger does, so focus lands
 * where a keyboard user expects.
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
const DropdownMenuGroup: ParentComponent<PartProps<SafeProps<"div">>> = (props) => (
  <KobalteDropdownMenu.Group {...props} />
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
export type { DropdownMenuHandleValue, DropdownMenuItemProps };
