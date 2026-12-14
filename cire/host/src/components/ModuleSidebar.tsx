import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { createSlidingPill } from "@cire/ui/sliding-pill";
import { Portal, type JSX } from "@solidjs/web";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/solid/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/solid/tooltip";
import {
  createEffect,
  createSignal,
  createUniqueId,
  flush,
  For,
  lazy,
  Loading,
  omit,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";

import type { Module } from "../lib/dashboard-route";
import { type LockedExport as LockedExportSpec, lockedExportFor } from "../lib/locked-exports";
import { isModuleLocked, MODULE_NAV, type ModuleDef, moduleDef } from "../lib/module-nav";
import { createPointerDwell } from "../lib/pointer-dwell";
import { readRailCollapsed, writeRailCollapsed } from "../lib/rail-preference";
import { type Tier, TIER_LABEL } from "../lib/tiers";
import { haptic } from "../lib/touch-feedback";
import { LayoutGrid, Lock, PanelLeftClose, PanelLeftOpen } from "./icons";
import LockedExport from "./LockedExport";
import ModuleIcon from "./ModuleIcon";
import UpgradeDialog from "./UpgradeDialog";

const MenuSheet = lazy(() => import("./MenuSheet"));

const rowBase =
  "font-body flex w-full items-center rounded-sm text-left tracking-ui-wider uppercase " +
  "transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";

const rowIdle = "text-text-muted hover:text-text hover:bg-surface/50";

const railActive = "text-gold-ink";

const rowLocked = "text-text-faint cursor-default";

const PHONE_TABS = ["overview", "guests", "events", "invite"] as const satisfies readonly Module[];

const tabBase =
  "font-body text-ui-xs tracking-ui-normal flex min-w-0 flex-1 flex-col items-center justify-center gap-1 " +
  "transition-ui-colors duration-(--dur-fast) ease-(--ease-out) touch-manipulation";

const tabIdle = "text-text-muted hover:text-text";

const tabActive = "text-gold-ink font-semibold";

const tabMark =
  "grid h-7 w-12 place-items-center rounded-full transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";

const menuTile =
  "font-body text-ui-xs tracking-ui-normal relative flex w-full flex-col items-center justify-center gap-2 " +
  "rounded-ui-field border px-2 py-4 text-center transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";

const menuTileIdle = "border-border bg-surface-raised text-text hover:border-border-strong";

const menuTileActive = "border-gold-dim bg-gold/10 text-gold-ink font-semibold";

const menuTileLocked = "border-border bg-transparent text-text-faint cursor-default";

const DWELL_MS = 3000;

const LEAVE_MS = 300;

const CARD_CONTROLS = "button:not(:disabled), a[href]";

const TIP_DELAY_MS = 300;

const EDGE = 8;

const unreferenced = <T extends JSX.HTMLAttributes<HTMLElement>>(attrs: T) =>
  omit(attrs, "aria-describedby", "aria-labelledby");

function RailTip(props: {
  enabled: boolean;
  label: string;
  detail?: JSX.Element;
  trigger?: () => HTMLElement | undefined;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const shown = () => props.enabled && open();
  onSettled(() => {
    const el = props.trigger?.();
    if (!el) return;
    const enter = () => {
      if (el.matches(":focus-visible")) setOpen(true);
    };
    const leave = () => setOpen(false);
    el.addEventListener("focusin", enter);
    el.addEventListener("focusout", leave);
    return () => {
      el.removeEventListener("focusin", enter);
      el.removeEventListener("focusout", leave);
    };
  });
  return (
    <Tooltip
      open={shown()}
      onOpenChange={(next) => setOpen(next && props.enabled)}
      disabled={!props.enabled}
      delay={TIP_DELAY_MS}
      closeDelay={TIP_DELAY_MS}
    >
      {props.children}
      <TooltipContent
        side="right"
        sideOffset={8}
        aria-hidden="true"
        data-rail-tip={shown() ? "" : undefined}
        class="rail-tip border-border bg-surface-raised z-50 flex max-w-64 flex-col gap-0.5 rounded-md border px-3 py-2 shadow-md"
      >
        <Show when={shown()}>
          <span class="font-body text-text text-ui-xs tracking-ui-wider uppercase">
            {props.label}
          </span>
          {props.detail}
        </Show>
      </TooltipContent>
    </Tooltip>
  );
}

function LockedRow(props: {
  mod: ModuleDef;
  rowClass: string;
  placement: "right-start" | "top";
  dwell: boolean;
  tip?: boolean;
  onCardChange?: (open: boolean) => void;
  onUpgrade: (row: HTMLElement) => void;
  weddingId: string;
  weddingSlug: string;
  lockedExport?: LockedExportSpec;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const [preview, setPreview] = createSignal(false);
  const [leaving, setLeaving] = createSignal(false);
  let row: HTMLButtonElement | undefined;
  let card: HTMLElement | undefined;
  const lock = () => props.mod.lock!;

  const dwell = createPointerDwell({
    openDelay: DWELL_MS,
    closeDelay: LEAVE_MS,
    onDwell: () => {
      if (open()) return;
      setLeaving(false);
      setPreview(true);
      setOpen(true);
    },
    onLeave: () => {
      if (!open() || !preview()) return;
      setLeaving(true);
      setOpen(false);
    },
    armLeave: () => open() && preview(),
  });

  createEffect(open, (isOpen) => {
    props.onCardChange?.(isOpen);
  });

  const align = (): "start" | "center" | "end" => {
    if (props.placement === "top") return "center";
    if (!row) return "start";
    const height = card?.offsetHeight ?? 0;
    const { top, bottom } = row.getBoundingClientRect();
    const pastFoot = top + height - (window.innerHeight - EDGE);
    const pastHead = EDGE - (bottom - height);
    return pastFoot > 0 && pastHead < pastFoot ? "end" : "start";
  };

  return (
    <Popover
      open={open()}
      onOpenChange={(next) => {
        dwell.cancel();
        setPreview(false);
        if (next) setLeaving(false);
        setOpen(next);
      }}
      container={row?.closest('[role="dialog"]')}
    >
      <RailTip
        enabled={props.tip ?? false}
        trigger={() => row}
        label={props.mod.label}
        detail={<Eyebrow as="span">Included with {TIER_LABEL[lock().tier]}</Eyebrow>}
      >
        <TooltipTrigger
          ref={row}
          aria-label={`${props.mod.label} — locked. Included with ${TIER_LABEL[lock().tier]}.`}
          onPointerEnter={(event: PointerEvent) => {
            if (props.dwell) dwell.enterTrigger(event);
          }}
          onPointerLeave={(event: PointerEvent) => {
            if (props.dwell) dwell.leave(event);
          }}
          class={props.rowClass}
          render={(attrs) => <PopoverTrigger {...unreferenced(attrs)} />}
        >
          {props.children}
        </TooltipTrigger>
      </RailTip>

      <PopoverContent
        side={props.placement === "top" ? "top" : "right"}
        align={align()}
        sideOffset={8}
        initialFocus={preview() ? "none" : CARD_CONTROLS}
        finalFocus={leaving() ? "none" : "trigger"}
        ref={(el: HTMLElement) => {
          card = el;
        }}
        onFocusIn={() => setPreview(false)}
        onPointerEnter={(event: PointerEvent) => {
          if (props.dwell) dwell.enterCard(event);
        }}
        onPointerLeave={(event: PointerEvent) => {
          if (props.dwell) dwell.leave(event);
        }}
        class="border-border bg-surface-raised menu-pop z-50 flex w-64 flex-col gap-2 rounded-md border p-3 shadow-(--elev-2) outline-none"
      >
        <Eyebrow>Included with {TIER_LABEL[lock().tier]}</Eyebrow>
        <PopoverTitle
          render={(attrs) => <p {...attrs} />}
          class="font-display text-text text-ui-md leading-ui-tight font-light"
        >
          {lock().title}
        </PopoverTitle>
        <PopoverDescription class="text-text-muted text-ui-sm leading-ui-snug">
          {lock().blurb}
        </PopoverDescription>
        <Button
          variant="quiet"
          size="sm"
          type="button"
          onClick={() => {
            setOpen(false);
            if (row) props.onUpgrade(row);
          }}
          class="mt-1"
        >
          Upgrade to {TIER_LABEL[lock().tier]}
        </Button>
        <Show when={props.lockedExport}>
          {(spec) => (
            <LockedExport
              weddingId={props.weddingId}
              weddingSlug={props.weddingSlug}
              spec={spec()}
            />
          )}
        </Show>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The dashboard's module nav.
 *
 * Two surfaces, one source of truth ({@link MODULE_NAV}), switched by a
 * **container** query on the shell rather than a viewport query, so the nav
 * responds to the width it actually gets:
 *
 * - Wide container — a persistent vertical rail with a gold marker on the
 *   active module.
 * - Narrow container — a bar fixed to the foot of the screen, in reach of a
 *   thumb: Overview, Guests, Events and Invite, then More. More opens every
 *   module as a grid of tiles in a sheet that rises from the bar, all of them
 *   on one screen with no scrolling. The sheet is `@shared/ui`'s `Dialog`
 *   (`MenuSheet`), so focus trapping, escape-to-close, background scroll lock
 *   and `aria-modal` come from the library; focus goes back to More on close
 *   (`restoreFocus`), or to the rail's open module when More has gone with the
 *   bar. When the open module is not one of the bar's four, More wears its
 *   icon and name.
 *
 * Only one surface is laid out at a time — the other is `display: none`, so
 * assistive tech sees one nav, never a duplicate.
 *
 * A module the wedding's tier does not include keeps its row on both surfaces.
 * It is faded, navigates nowhere, and offers the upgrade instead — see
 * {@link LockedRow}.
 *
 * The rail collapses to its icons and back from a toggle at its top, and the
 * browser remembers the choice (`lib/rail-preference.ts`). Collapsed, every row
 * is still one click away and still marked when active; its label moves into
 * {@link RailTip}. The sheet ignores the choice: a phone has no room to give.
 */
export default function ModuleSidebar(props: {
  active: Module;
  weddingId: string;
  /** Names the locked modules' downloads (`cire-budget-<slug>.csv`). */
  weddingSlug: string;
  /** The wedding's plan tier — what decides which rows are locked. */
  tier: Tier;
  /** An owner of this wedding? Only an owner's locked cards offer a download:
   *  every export is owner-only. */
  canManage: boolean;
  onSelect: (module: Module) => void;
}) {
  const [sheetOpen, setSheetOpen] = createSignal(false);
  const [narrow, setNarrow] = createSignal(true);
  const [probed, setProbed] = createSignal(typeof ResizeObserver === "undefined");
  createEffect(narrow, (isNarrow) => {
    if (typeof document === "undefined") return;
    document.documentElement.toggleAttribute("data-tab-bar", isNarrow);
  });
  onCleanup(() => {
    if (typeof document !== "undefined") document.documentElement.removeAttribute("data-tab-bar");
  });
  const [upgrading, setUpgrading] = createSignal<ModuleDef | null>(null);
  let upgradeOpener: HTMLElement | undefined;
  let sheetTrigger: HTMLButtonElement | undefined;

  const [collapsed, setCollapsed] = createSignal(readRailCollapsed());
  const [moved, setMoved] = createSignal(false);
  const [sliding, setSliding] = createSignal(false);
  const [cardOpen, setCardOpen] = createSignal(false);
  const railTips = () => collapsed() && !cardOpen();
  const navId = createUniqueId();

  const toggleRail = () => {
    const next = !collapsed();
    setSliding(true);
    setCollapsed(next);
    setMoved(true);
    writeRailCollapsed(next);
  };

  const slideEnded = () => setSliding(false);

  const offerUpgrade = (mod: ModuleDef, opener: HTMLElement | undefined) => {
    upgradeOpener = opener;
    setUpgrading(mod);
  };

  const endUpgrade = () => {
    setUpgrading(null);
    flush();
    upgradeOpener?.focus();
    upgradeOpener = undefined;
  };

  const current = () => moduleDef(props.active);

  const restoreFocus = () => {
    if (sheetTrigger?.isConnected) {
      sheetTrigger.focus();
      return;
    }
    document.querySelector<HTMLElement>('[data-rail] [aria-current="page"]')?.focus();
  };

  const inMenu = () => !(PHONE_TABS as readonly Module[]).includes(props.active);
  const moreWord = () => (inMenu() ? current().label : "More");

  const lockedExport = (module: Module): LockedExportSpec | undefined =>
    props.canManage ? lockedExportFor(module) : undefined;

  const pill = createSlidingPill(() => props.active);

  const select = (module: Module) => {
    props.onSelect(module);
    setSheetOpen(false);
  };

  let narrowProbe: HTMLElement | undefined;
  onSettled(() => {
    const el = narrowProbe;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect;
      if (!box) return;
      const shown = box.width > 0 || box.height > 0;
      setNarrow(shown);
      setProbed(true);
      if (!shown) setSheetOpen(false);
    });
    observer.observe(el);
    return () => observer.disconnect();
  });

  return (
    <>
      <div
        data-rail=""
        onTransitionEnd={slideEnded}
        class={`hidden shrink-0 flex-col @2xl/shell:sticky @2xl/shell:top-[calc(var(--chrome-h)+1.5rem)] @2xl/shell:flex @2xl/shell:self-start ${
          sliding() ? "transition-[width] duration-(--dur-base) ease-(--ease-in-out)" : ""
        } ${collapsed() ? "w-10.5" : "w-52 @5xl/shell:w-56"}`}
      >
        <div class="border-border mb-2 border-b pb-2">
          <RailTip
            enabled={!cardOpen()}
            label={collapsed() ? "Expand sidebar" : "Collapse sidebar"}
          >
            <TooltipTrigger
              aria-label={collapsed() ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed() ? "true" : "false"}
              aria-controls={navId}
              onClick={toggleRail}
              class={`${rowIdle} transition-ui-colors flex w-fit items-center rounded-sm px-3 py-2 duration-(--dur-fast) ease-(--ease-out)`}
              render={(attrs) => <button {...unreferenced(attrs)} />}
            >
              <ModuleIcon icon={collapsed() ? PanelLeftOpen : PanelLeftClose} class="opacity-80" />
            </TooltipTrigger>
          </RailTip>
        </div>
        <nav
          id={navId}
          ref={pill.track}
          aria-label="Wedding modules"
          class="relative flex flex-col gap-0.5"
        >
          <span
            aria-hidden="true"
            class="bg-gold/10 pointer-events-none absolute top-0 left-0 rounded-sm"
            style={pill.style()}
          >
            <span class="bg-gold absolute inset-y-1 left-0 w-0.5 rounded-full" />
          </span>
          <For each={MODULE_NAV}>
            {(mod) => {
              const isActive = () => props.active === mod.id;
              const locked = () => isModuleLocked(mod.id, props.tier);
              const hintId = createUniqueId();
              const Body = () => (
                <>
                  <ModuleIcon
                    icon={mod.icon}
                    class={collapsed() ? "" : isActive() ? "text-gold opacity-80" : "opacity-80"}
                  />
                  <span
                    class={
                      collapsed()
                        ? "w-0 overflow-hidden whitespace-nowrap"
                        : `min-w-0 truncate ${moved() ? "rail-label" : ""} ${locked() ? "text-text-muted" : ""}`
                    }
                  >
                    {mod.label}
                  </span>
                </>
              );
              const railRow = () =>
                `${rowBase} ${collapsed() ? "" : "gap-3"} relative px-3 py-2 text-ui-sm`;
              return (
                <Show
                  when={locked()}
                  fallback={
                    <RailTip
                      enabled={railTips()}
                      label={mod.label}
                      detail={
                        <span class="font-body text-text-muted text-ui-xs leading-ui-snug">
                          {mod.hint}
                        </span>
                      }
                    >
                      <TooltipTrigger
                        ref={pill.item(mod.id)}
                        aria-current={isActive() ? "page" : undefined}
                        title={collapsed() ? undefined : mod.hint}
                        onClick={() => props.onSelect(mod.id)}
                        class={`${railRow()} ${isActive() ? railActive : rowIdle}`}
                        render={(attrs) => (
                          <button
                            {...unreferenced(attrs)}
                            aria-describedby={collapsed() ? hintId : undefined}
                          />
                        )}
                      >
                        <Body />
                        <Show when={collapsed()}>
                          <span id={hintId} hidden>
                            {mod.hint}
                          </span>
                        </Show>
                      </TooltipTrigger>
                    </RailTip>
                  }
                >
                  <LockedRow
                    mod={mod}
                    placement="right-start"
                    rowClass={`${railRow()} ${rowLocked}`}
                    dwell={!collapsed()}
                    tip={railTips()}
                    onCardChange={setCardOpen}
                    onUpgrade={(row) => offerUpgrade(mod, row)}
                    weddingId={props.weddingId}
                    weddingSlug={props.weddingSlug}
                    lockedExport={lockedExport(mod.id)}
                  >
                    <Body />
                  </LockedRow>
                </Show>
              );
            }}
          </For>
        </nav>
      </div>

      <span
        ref={narrowProbe}
        aria-hidden="true"
        class="pointer-events-none invisible absolute size-px @2xl/shell:hidden"
      />
      <Show when={narrow()}>
        <Portal>
          <nav
            aria-label="Main modules"
            data-tab-bar=""
            class="border-border bg-bg/95 fixed inset-x-0 bottom-0 z-30 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
          >
            <ul class="mx-auto grid h-(--tabbar-h) max-w-lg grid-cols-5 px-1">
              <For each={PHONE_TABS}>
                {(id) => {
                  const mod = moduleDef(id);
                  const isActive = () => props.active === id;
                  return (
                    <li class="flex">
                      <button
                        type="button"
                        aria-current={isActive() ? "page" : undefined}
                        onClick={() => select(id)}
                        class={`${tabBase} ${isActive() ? tabActive : tabIdle}`}
                      >
                        <span class={`${tabMark} ${isActive() ? "bg-gold/10" : ""}`}>
                          <ModuleIcon icon={mod.icon} />
                        </span>
                        <span class="max-w-full truncate">{mod.label}</span>
                      </button>
                    </li>
                  );
                }}
              </For>
              <li class="flex">
                <button
                  type="button"
                  ref={sheetTrigger}
                  aria-haspopup="dialog"
                  aria-expanded={sheetOpen() ? "true" : "false"}
                  onClick={() => setSheetOpen(true)}
                  aria-label={`${moreWord()}, open wedding navigation`}
                  class={`${tabBase} ${inMenu() ? tabActive : sheetOpen() ? "text-gold-ink" : tabIdle}`}
                >
                  <span class={`${tabMark} ${inMenu() ? "bg-gold/10" : ""}`}>
                    <ModuleIcon icon={inMenu() ? current().icon : LayoutGrid} />
                  </span>
                  <span aria-hidden="true" class="max-w-full truncate">
                    {moreWord()}
                  </span>
                </button>
                <Show when={probed()}>
                  <Loading>
                    <MenuSheet
                      open={sheetOpen()}
                      onOpenChange={(open) => {
                        if (!open) haptic("dismiss");
                        setSheetOpen(open);
                      }}
                      onClosed={restoreFocus}
                    >
                      <nav aria-label="All wedding modules" class="px-4 pt-3 pb-5">
                        <ul class="grid grid-cols-3 gap-2 @md/menu:grid-cols-4">
                          <For each={MODULE_NAV}>
                            {(mod) => {
                              const isActive = () => props.active === mod.id;
                              const locked = () => isModuleLocked(mod.id, props.tier);
                              const Body = () => (
                                <>
                                  <Show when={locked()}>
                                    <Lock
                                      aria-hidden="true"
                                      strokeWidth={1.75}
                                      class="absolute top-2 right-2 size-3"
                                    />
                                  </Show>
                                  <ModuleIcon
                                    icon={mod.icon}
                                    class={
                                      isActive() ? "text-gold" : locked() ? "" : "text-gold-dim"
                                    }
                                  />
                                  <span class={locked() ? "text-text-muted" : ""}>{mod.label}</span>
                                </>
                              );
                              return (
                                <li class="flex">
                                  <Show
                                    when={locked()}
                                    fallback={
                                      <button
                                        type="button"
                                        aria-current={isActive() ? "page" : undefined}
                                        onClick={() => select(mod.id)}
                                        class={`${menuTile} ${isActive() ? menuTileActive : menuTileIdle}`}
                                      >
                                        <Body />
                                      </button>
                                    }
                                  >
                                    <LockedRow
                                      mod={mod}
                                      placement="top"
                                      rowClass={`${menuTile} ${menuTileLocked}`}
                                      dwell={false}
                                      weddingId={props.weddingId}
                                      weddingSlug={props.weddingSlug}
                                      lockedExport={lockedExport(mod.id)}
                                      onUpgrade={() => {
                                        setSheetOpen(false);
                                        offerUpgrade(mod, sheetTrigger);
                                      }}
                                    >
                                      <Body />
                                    </LockedRow>
                                  </Show>
                                </li>
                              );
                            }}
                          </For>
                        </ul>
                      </nav>
                    </MenuSheet>
                  </Loading>
                </Show>
              </li>
            </ul>
          </nav>
        </Portal>
      </Show>

      <Show when={upgrading()}>
        {(mod) => (
          <Portal>
            <UpgradeDialog
              open
              weddingId={props.weddingId}
              tier={mod().lock!.tier}
              module={mod().id}
              title={TIER_LABEL[mod().lock!.tier]}
              blurb={mod().lock!.blurb}
              onClose={endUpgrade}
            />
          </Portal>
        )}
      </Show>
    </>
  );
}
