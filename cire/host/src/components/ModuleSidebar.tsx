import Button, { proseLinkClass } from "@cire/ui/button";
import { cardBoxClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import { createSlidingPill } from "@cire/ui/sliding-pill";
import { Chip } from "@shared/ui/ui/chip";
import { Meter } from "@shared/ui/ui/meter";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@shared/ui/ui/popover";
import type { SafeProps } from "@shared/ui/ui/props";
import { Portal, type JSX } from "@solidjs/web";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/solid/tooltip";
import {
  createEffect,
  createMemo,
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
  untrack,
} from "solid-js";

import type { Module } from "../lib/dashboard-route";
import { countdownWords, formatEventDay, todayWords } from "../lib/event-day";
import { followInApp, type InAppLink } from "../lib/link-click";
import { type LockedExport as LockedExportSpec, lockedExportFor } from "../lib/locked-exports";
import {
  isModuleLocked,
  MODULE_NAV,
  MODULE_SECTIONS,
  type ModuleDef,
  moduleDef,
  type ModuleSection,
} from "../lib/module-nav";
import { createPointerDwell } from "../lib/pointer-dwell";
import type { RailCard } from "../lib/rail-card";
import { type RailCounts, repliesWords } from "../lib/rail-counts";
import { readRailChoice, type RailChoice, writeRailChoice } from "../lib/rail-preference";
import { isPaidTier, type PaidTier, type Tier, TIER_LABEL, TIERS } from "../lib/tiers";
import { haptic } from "../lib/touch-feedback";
import { formatMonth } from "../lib/wedding-month";
import {
  CalendarOff,
  CalendarPlus,
  Gem,
  LayoutGrid,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
} from "./icons";
import LockedExport from "./LockedExport";
import ModuleIcon from "./ModuleIcon";
import UpgradeDialog from "./UpgradeDialog";

const MenuSheet = lazy(() => import("./MenuSheet"));

const rowLayout = "font-body flex w-full items-center tracking-ui-normal";

const rowBase = `${rowLayout} rounded-sm text-left transition-ui-colors duration-(--dur-fast) ease-(--ease-out)`;

const tipName = "font-body text-text text-ui-xs leading-ui-snug wrap-anywhere";

const tipDetail = "font-body text-text-muted text-ui-xs leading-ui-snug";

const rowIdle = "text-text-muted hover:text-text hover:bg-surface/50";

const railActive = "text-gold-ink";

const rowLocked = "text-text-faint cursor-default";

const railCountClass = "font-ui-mono text-text-muted text-ui-xs whitespace-nowrap tabular-nums";

const PHONE_TABS = ["overview", "guests", "events", "invite"] as const satisfies readonly Module[];

const tabBase =
  "font-body text-ui-xs tracking-ui-normal flex min-w-0 flex-1 flex-col items-center justify-center gap-1 " +
  "transition-ui-colors duration-(--dur-fast) ease-(--ease-out) touch-manipulation";

const tabIdle = "text-text-muted hover:text-text";

const tabActive = "text-gold-ink font-semibold";

const tabMark =
  "grid h-7 w-full max-w-12 place-items-center rounded-full transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";

const tabWord =
  "max-w-full truncate max-[20rem]:overflow-visible max-[20rem]:text-[min(var(--text-ui-xs),5vw)]";

const menuTile =
  "font-body text-ui-xs tracking-ui-normal relative flex w-full flex-col items-center justify-center gap-2 " +
  "rounded-ui-field border px-2 py-4 text-center transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";

const menuRow =
  "font-body text-ui-sm flex w-full items-center gap-3 rounded-ui-field border px-3 py-3 text-left " +
  "transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";

const menuTileIdle = "border-border bg-surface-raised text-text hover:border-border-strong";

const menuTileActive = "border-gold-dim bg-gold/10 text-gold-ink font-semibold";

const menuTileLocked = "border-border bg-transparent text-text-faint cursor-default";

const railBox =
  "hidden w-(--rail-w) shrink-0 flex-col me-(--rail-gap) [--rail-air:1.5rem] low:[--rail-air:0.75rem] " +
  "@2xl/shell:sticky @2xl/shell:top-[calc(var(--chrome-h)+var(--rail-air))] @2xl/shell:flex @2xl/shell:max-h-[calc(100svh-var(--chrome-h)-2*var(--rail-air))] @2xl/shell:self-start " +
  "short:sticky short:top-2 short:flex short:max-h-[calc(100svh-var(--top-bar-h)-1.25rem)] short:self-start";

const railToggleBox =
  "border-border short:hidden mb-2 flex h-[calc(var(--strip-h)+1rem+1px)] shrink-0 items-center border-b";

const railRowText = "py-(--rail-row-py) text-(length:--rail-text)";

const SCROLL_FADE_PX = 24;

interface NavGroup {
  section: ModuleSection;
  modules: ModuleDef[];
}

const GROUPS: readonly NavGroup[] = MODULE_SECTIONS.map((section) => ({
  section,
  modules: MODULE_NAV.filter((mod) => mod.section === section.id),
}));

const RAIL_GROUPS = GROUPS.filter((group) => group.section.id !== "footer");

const FOOTER_MODULES = GROUPS.find((group) => group.section.id === "footer")?.modules ?? [];

const SHEET_GROUPS: readonly NavGroup[] = RAIL_GROUPS.map((group) =>
  group.section.id === "start"
    ? { ...group, modules: [...group.modules, ...FOOTER_MODULES] }
    : group,
);

/** The row a nav rail and the page beside it sit in, or the column they stack
 *  in once the rail has gone. Its parent is the `@container/shell`. */
export const BESIDE_RAIL = "beside-rail";

interface UpgradeOffer {
  tier: PaidTier;
  module: Module;
  title: string;
  blurb: string;
}

const lockOffer = (mod: ModuleDef): UpgradeOffer => ({
  tier: mod.lock!.tier,
  module: mod.id,
  title: TIER_LABEL[mod.lock!.tier],
  blurb: mod.lock!.blurb,
});

const listFormat = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

const planOffer = (tier: PaidTier, from: Module): UpgradeOffer => ({
  tier,
  module: from,
  title: TIER_LABEL[tier],
  blurb: `Opens ${listFormat.format(
    MODULE_NAV.filter((mod) => mod.lock?.tier === tier).map((mod) => mod.label),
  )}.`,
});

const nextTier = (tier: Tier): PaidTier | undefined => {
  const next = TIERS[TIERS.indexOf(tier) + 1];
  return isPaidTier(next) ? next : undefined;
};

const DWELL_MS = 3000;

const LEAVE_MS = 300;

const CARD_CONTROLS = "button:not(:disabled), a[href]";

const TIP_DELAY_MS = 300;

const TIP_GAP = 8;

const CARD_TIP_DROP = 54;

function shownPart(card: HTMLElement): DOMRect {
  const { left, top, width, bottom } = card.getBoundingClientRect();
  const box = card.closest("[data-rail-scroll]");
  if (!box) return new DOMRect(left, top, width, bottom - top);
  const edge = box.getBoundingClientRect().top + parseFloat(getComputedStyle(box).paddingTop);
  const from = Math.min(Math.max(top, edge), bottom);
  return new DOMRect(left, from, width, bottom - from);
}

const unreferenced = <T extends JSX.HTMLAttributes<HTMLElement>>(attrs: T) =>
  omit(attrs, "aria-describedby");

function RailTip(props: {
  enabled: boolean;
  label?: string;
  detail?: JSX.Element;
  card?: () => HTMLElement | undefined;
  toggleable?: boolean;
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
    el.addEventListener("focusin", enter);
    return () => el.removeEventListener("focusin", enter);
  });
  const beside = () => {
    const card = props.card;
    if (!card) return {};
    return {
      align: "start" as const,
      alignOffset: CARD_TIP_DROP,
      anchor: {
        getBoundingClientRect: () => {
          const el = card();
          return el ? shownPart(el) : new DOMRect();
        },
      },
    };
  };
  return (
    <Tooltip
      open={shown()}
      onOpenChange={(next) => setOpen(next && props.enabled)}
      disabled={!props.enabled}
      toggleable={props.toggleable}
      delay={TIP_DELAY_MS}
      closeDelay={TIP_DELAY_MS}
    >
      {props.children}
      <TooltipContent
        side="right"
        sideOffset={TIP_GAP}
        {...beside()}
        aria-hidden="true"
        data-rail-tip={shown() ? "" : undefined}
        class="rail-tip border-border bg-surface-raised z-50 max-w-64 rounded-md border px-3 py-2 shadow-md"
      >
        <Show when={shown()}>
          <span aria-hidden="true" class="flex flex-col gap-0.5">
            <Show when={props.label}>
              <span class="font-body text-text text-ui-xs tracking-ui-wider uppercase">
                {props.label}
              </span>
            </Show>
            {props.detail}
          </span>
        </Show>
      </TooltipContent>
    </Tooltip>
  );
}

function RailHeading(props: { label: string; words: string; divider: string }) {
  return (
    <div class="relative flex h-8 items-end px-3 pb-1.5">
      <div class={props.words}>
        <Eyebrow as="h2" tone="muted">
          {props.label}
        </Eyebrow>
      </div>
      <span
        aria-hidden="true"
        data-rail-divider=""
        class={`bg-border absolute top-1/2 left-3 h-px w-4.5 ${props.divider}`}
      />
    </div>
  );
}

interface CountFrame {
  text: string;
  parts: { ch: string; old?: string; changed: boolean }[];
  dir: 1 | -1;
  version: number;
}

const leadingNumber = (text: string) => Number.parseInt(text, 10) || 0;

function RailCount(props: { text: string; arrive: boolean }) {
  const [ended, setEnded] = createSignal(-1);
  const frame = createMemo<CountFrame>((prev) => {
    const text = props.text;
    if (prev === undefined) {
      const changed = untrack(() => props.arrive);
      return { text, parts: [...text].map((ch) => ({ ch, changed })), dir: 1, version: 0 };
    }
    if (prev.text === text) return prev;
    const same = prev.text.length === text.length;
    const midway = prev.parts.some((part) => part.changed) && untrack(ended) !== prev.version;
    return {
      text,
      parts: [...text].map((ch, i) =>
        same && prev.text[i] === ch
          ? { ch, changed: false }
          : { ch, old: same && !midway ? prev.text[i] : undefined, changed: true },
      ),
      dir: leadingNumber(text) >= leadingNumber(prev.text) ? 1 : -1,
      version: prev.version + 1,
    };
  });
  const moving = () => ended() !== frame().version;
  return (
    <span
      aria-hidden="true"
      data-rail-count=""
      onAnimationEnd={() => setEnded(frame().version)}
      style={{ "--count-dir": String(frame().dir) }}
      class={railCountClass}
    >
      <For each={frame().parts}>
        {(part) => (
          <Show when={part.changed && moving()} fallback={part.ch}>
            <span class="relative inline-block">
              <Show when={part.old}>{(old) => <span class="rail-count-old">{old()}</span>}</Show>
              <span class="rail-count-new">{part.ch}</span>
            </span>
          </Show>
        )}
      </For>
    </span>
  );
}

function RailPill(props: { style: JSX.CSSProperties }) {
  return (
    <span
      aria-hidden="true"
      class="bg-gold/10 pointer-events-none absolute top-0 left-0 rounded-sm"
      style={props.style}
    >
      <span class="bg-gold-mark absolute inset-y-1 left-0 w-0.5 rounded-full" />
    </span>
  );
}

const tileClass = "flex h-full w-10 flex-col items-center justify-center rounded-ui-lg";

/** What the rail's card greets the host with on the Overview. */
interface RailWelcome {
  /** Their display name or handle; absent when the session has neither. */
  name?: string;
  /** The shell's day clock, so the date turns over at midnight. */
  now: number;
}

function createToggled(collapsed: () => boolean, pressed: () => boolean) {
  const seen = createMemo<{ collapsed: boolean; toggled: boolean }>((was) => {
    const now = collapsed();
    const byPress = pressed();
    if (was === undefined) return { collapsed: now, toggled: false };
    if (was.collapsed === now) return was;
    return { collapsed: now, toggled: was.toggled || byPress };
  });
  return () => seen().toggled;
}

function RailWeddingCard(props: {
  card: RailCard;
  collapsed: boolean;
  pressed: boolean;
  tips: boolean;
  setMonthLink?: InAppLink;
  box: () => HTMLElement | undefined;
}) {
  const coming = createMemo(() => {
    const { countdown } = props.card;
    if (countdown?.kind !== "event") return undefined;
    const { name, date, days } = countdown;
    return { name, day: formatEventDay(date), days, ...countdownWords(days) };
  });
  const month = () =>
    props.card.countdown?.kind === "month" ? props.card.countdown.month : undefined;
  const link = () => (props.card.countdown?.kind === "none" ? props.setMonthLink : undefined);
  const headline = () => {
    const next = coming();
    if (next) return next.unit ? `${next.figure} ${next.unit}` : next.figure;
    const chosen = month();
    if (chosen) return formatMonth(chosen);
    return props.setMonthLink ? "Set a month" : "No month yet";
  };
  const replied = () => (props.card.replies ? repliesWords(props.card.replies) : undefined);
  const whole = () =>
    [headline(), coming()?.name, coming()?.day, replied()].filter(Boolean).join(". ");

  const countId = createUniqueId();
  const toggled = createToggled(
    () => props.collapsed,
    () => props.pressed,
  );

  const Bar = (bar: { label: string }) => (
    <Meter
      value={props.card.replies?.responded ?? 0}
      max={props.card.replies?.invited ?? 0}
      label={bar.label}
    />
  );

  const Tile = () => (
    <Show
      when={coming()}
      fallback={
        <Show
          when={month()}
          fallback={
            <ModuleIcon
              icon={props.setMonthLink ? CalendarPlus : CalendarOff}
              class={props.setMonthLink ? "text-gold-ink" : "text-text-muted"}
            />
          }
        >
          {(chosen) => (
            <>
              <span aria-hidden="true" class="font-body text-text text-ui-sm">
                {formatMonth(chosen()).slice(0, 3)}
              </span>
              <span aria-hidden="true" class="font-body text-text-muted text-ui-xs tabular-nums">
                {chosen().slice(0, 4)}
              </span>
            </>
          )}
        </Show>
      }
    >
      {(next) => (
        <>
          <span
            aria-hidden="true"
            class={`text-text ${next().days === 0 ? "font-body" : "font-ui-mono tabular-nums"} ${next().figure.length > 4 ? "text-ui-xs" : "text-ui-sm"}`}
          >
            {next().figure}
          </span>
          <Show when={next().days !== 0}>
            <span aria-hidden="true" class="font-body text-text-muted text-ui-xs">
              {next().days === 1 ? "day" : "days"}
            </span>
          </Show>
        </>
      )}
    </Show>
  );

  return (
    <Show
      when={props.collapsed}
      fallback={
        <div class={`flex h-full flex-col justify-center px-3 ${toggled() ? "rail-label" : ""}`}>
          <Show when={props.card.countdown !== null}>
            <Show
              when={coming()}
              fallback={
                <p
                  class={`font-body text-text text-ui-sm leading-ui-snug truncate ${link() ? "-m-1 p-1" : ""}`}
                >
                  <Show when={link()} fallback={<span class="text-ui-md">{headline()}</span>}>
                    {(to) => (
                      <a
                        href={to().href}
                        onClick={(event) => followInApp(to())(event)}
                        class={proseLinkClass()}
                      >
                        {headline()}
                      </a>
                    )}
                  </Show>
                </p>
              }
            >
              {(next) => (
                <RailTip
                  enabled={props.tips}
                  card={props.box}
                  toggleable
                  detail={
                    <>
                      <span dir="auto" class={tipName}>
                        {next().name}
                      </span>
                      <span class={tipDetail}>{next().day}</span>
                    </>
                  }
                >
                  <TooltipTrigger
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<img>`: the count, the name and the day are text, named as one thing
                    role="img"
                    tabindex={0}
                    aria-labelledby={countId}
                    class="cursor-default rounded-sm"
                    render={(attrs) => <div {...unreferenced(attrs)} />}
                  >
                    <div id={countId}>
                      <p class="font-body text-text text-ui-sm leading-ui-snug truncate">
                        <span
                          class={`text-ui-md ${next().days === 0 ? "" : "font-ui-mono tabular-nums"}`}
                        >
                          {next().figure}
                        </span>{" "}
                        <span class="text-text-muted">{next().unit}</span>
                      </p>
                      <p
                        dir="auto"
                        class="font-body text-text-muted text-ui-xs leading-ui-snug truncate text-left"
                      >
                        {next().name}
                      </p>
                      <span class="sr-only">{next().day}</span>
                    </div>
                  </TooltipTrigger>
                </RailTip>
              )}
            </Show>
          </Show>
          <Show when={replied()}>
            {(words) => (
              <div class={`flex flex-col gap-1 ${props.card.countdown === null ? "" : "mt-2"}`}>
                <Bar label={words()} />
                <RailCount text={words()} arrive={false} />
              </div>
            )}
          </Show>
        </div>
      }
    >
      <RailTip
        enabled={props.tips}
        label={headline()}
        card={props.box}
        toggleable={!link()}
        detail={
          <>
            <Show when={coming()}>
              {(next) => (
                <>
                  <span dir="auto" class={tipName}>
                    {next().name}
                  </span>
                  <span class={tipDetail}>{next().day}</span>
                </>
              )}
            </Show>
            <Show when={replied()}>
              {(words) => (
                <>
                  <span class="my-1 flex">
                    <Bar label={words()} />
                  </span>
                  <span class={tipDetail}>{words()}</span>
                </>
              )}
            </Show>
          </>
        }
      >
        <Show
          when={link()}
          fallback={
            <TooltipTrigger
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<img>`: the tile is drawn from text and an icon, named as one thing
              role="img"
              tabindex={0}
              aria-label={whole()}
              class={`${tileClass} cursor-default`}
              render={(attrs) => <div {...unreferenced(attrs)} />}
            >
              <Tile />
            </TooltipTrigger>
          }
        >
          {(to) => (
            <TooltipTrigger
              aria-label={headline()}
              class={`${tileClass} hover:bg-surface/50 transition-ui-colors duration-(--dur-fast) ease-(--ease-out)`}
              render={(attrs) => (
                <a
                  {...unreferenced(attrs)}
                  href={to().href}
                  onClick={(event) => followInApp(to())(event)}
                >
                  {attrs.children}
                </a>
              )}
            >
              <Tile />
            </TooltipTrigger>
          )}
        </Show>
      </RailTip>
      <Show when={link() && replied()}>{(words) => <span class="sr-only">{words()}</span>}</Show>
    </Show>
  );
}

function RailWelcomeCard(props: {
  welcome: RailWelcome;
  collapsed: boolean;
  pressed: boolean;
  tips: boolean;
  box: () => HTMLElement | undefined;
}) {
  const today = createMemo(() => todayWords(props.welcome.now));
  const name = () => props.welcome.name;
  const toggled = createToggled(
    () => props.collapsed,
    () => props.pressed,
  );
  return (
    <Show
      when={props.collapsed}
      fallback={
        <div class={`flex h-full flex-col justify-center px-3 ${toggled() ? "rail-label" : ""}`}>
          <p class="font-body text-text-muted text-ui-sm leading-ui-snug">
            {name() ? "Welcome back," : "Welcome back"}
          </p>
          <Show when={name()}>
            {(shown) => (
              <p
                dir="auto"
                class="font-body text-text text-ui-md leading-ui-snug truncate text-left"
              >
                {shown()}
              </p>
            )}
          </Show>
          <p class="font-body text-text-muted text-ui-xs leading-ui-snug mt-1">{today().full}</p>
        </div>
      }
    >
      <RailTip
        enabled={props.tips}
        label="Welcome back"
        card={props.box}
        toggleable
        detail={
          <>
            <Show when={name()}>
              {(shown) => (
                <span dir="auto" class={tipName}>
                  {shown()}
                </span>
              )}
            </Show>
            <span class={tipDetail}>{today().full}</span>
          </>
        }
      >
        <TooltipTrigger
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<img>`: the tile is drawn from text, named as one thing
          role="img"
          tabindex={0}
          aria-label={`${["Welcome back", name()].filter(Boolean).join(", ")}. ${today().full}`}
          class={`${tileClass} cursor-default`}
          render={(attrs) => <div {...unreferenced(attrs)} />}
        >
          <span aria-hidden="true" class="font-ui-mono text-text text-ui-sm tabular-nums">
            {today().day}
          </span>
          <span aria-hidden="true" class="font-body text-text-muted text-ui-xs">
            {today().month}
          </span>
        </TooltipTrigger>
      </RailTip>
    </Show>
  );
}

function RailCardBox(props: {
  welcome: RailWelcome | undefined;
  card: RailCard | null | undefined;
  collapsed: boolean;
  pressed: boolean;
  tips: boolean;
  setMonthLink?: InAppLink;
}) {
  let boxEl: HTMLDivElement | undefined;
  const box = () => boxEl;
  const facts = () => {
    const { card } = props;
    return card && (card.countdown !== null || (!props.collapsed && card.replies)) ? card : null;
  };
  const words = createMemo<{ kind: "welcome" | "facts" | null; class: string }>((was) => {
    const kind = props.welcome ? "welcome" : facts() ? "facts" : null;
    if (was?.kind === kind) return was;
    return { kind, class: was?.kind ? "rail-card-arrive h-full" : "h-full" };
  });
  return (
    <Show when={words().kind !== null}>
      <div
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<fieldset>`: the card holds facts and a link, no form controls
        role="group"
        aria-label={props.welcome ? "Welcome" : "Countdown and replies"}
        data-rail-card=""
        ref={(el) => {
          boxEl = el;
        }}
        class={`${cardBoxClass()} rail-card-arrive h-23 ${props.collapsed ? "low:hidden" : ""}`}
      >
        <Show
          when={props.welcome}
          fallback={
            <Show when={facts()}>
              {(card) => (
                <div class={words().class}>
                  <RailWeddingCard
                    card={card()}
                    collapsed={props.collapsed}
                    pressed={props.pressed}
                    tips={props.tips}
                    setMonthLink={props.setMonthLink}
                    box={box}
                  />
                </div>
              )}
            </Show>
          }
        >
          {(welcome) => (
            <div class={words().class}>
              <RailWelcomeCard
                welcome={welcome()}
                collapsed={props.collapsed}
                pressed={props.pressed}
                tips={props.tips}
                box={box}
              />
            </div>
          )}
        </Show>
      </div>
    </Show>
  );
}

function LockTitle(props: SafeProps<"p">) {
  return <p {...props} class="font-display text-text text-ui-md leading-ui-tight font-light" />;
}

function LockBlurb(props: SafeProps<"p">) {
  return <p {...props} class="text-text-muted text-ui-sm leading-ui-snug" />;
}

function LockedRow(props: {
  mod: ModuleDef;
  rowClass: string;
  placement: "right-start" | "top";
  dwell: boolean;
  tip?: boolean;
  onCardChange?: (open: boolean) => void;
  onUpgrade: (row: HTMLElement) => void;
  canUpgrade: boolean;
  weddingId: string;
  weddingSlug: string;
  lockedExport?: LockedExportSpec;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const [preview, setPreview] = createSignal(false);
  const [leaving, setLeaving] = createSignal(false);
  let row: HTMLButtonElement | undefined;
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

  return (
    <Popover
      open={open()}
      onOpenChange={(next) => {
        dwell.cancel();
        setPreview(false);
        if (next) setLeaving(false);
        setOpen(next);
      }}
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
        align={props.placement === "top" ? "center" : "start"}
        sideOffset={8}
        initialFocus={preview() ? "none" : CARD_CONTROLS}
        finalFocus={leaving() ? "none" : "trigger"}
        focusRing={!props.canUpgrade}
        motion="menu-pop"
        variant="accent"
        padding="loose"
        container={row?.closest('[role="dialog"]') ? row.parentElement : null}
        onFocusIn={() => setPreview(false)}
        onPointerEnter={(event: PointerEvent) => {
          if (props.dwell) dwell.enterCard(event);
        }}
        onPointerLeave={(event: PointerEvent) => {
          if (props.dwell) dwell.leave(event);
        }}
        class="flex w-64 flex-col gap-2"
      >
        <Eyebrow>Included with {TIER_LABEL[lock().tier]}</Eyebrow>
        <PopoverTitle render={(attrs) => <LockTitle {...attrs} />}>{lock().title}</PopoverTitle>
        <PopoverDescription render={(attrs) => <LockBlurb {...attrs} />}>
          {lock().blurb}
        </PopoverDescription>
        <Show when={props.canUpgrade}>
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
        </Show>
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

const SAMPLE_LOOK = {
  collapsed: {
    row: "",
    label: "w-0 overflow-hidden whitespace-nowrap",
    words: "sr-only",
    divider: "",
    room: "low:h-2",
  },
  expanded: {
    row: "gap-3 short:gap-0",
    label: "min-w-0 truncate short:w-0",
    words: "short:sr-only",
    divider: "hidden short:block",
    room: "short:h-2",
  },
  auto: {
    row: "gap-3 @max-6xl/shell:gap-0 short:gap-0",
    label: "min-w-0 truncate @max-6xl/shell:w-0 short:w-0",
    words: "@max-6xl/shell:sr-only short:sr-only",
    divider: "hidden @max-6xl/shell:block short:block",
    room: "@max-6xl/shell:low:h-2 short:h-2",
  },
} as const;

/** The rail in its own rows with nothing to press, for `PortalOutline` to draw
 *  hollow before the wedding is known. Every wedding has these rows; its plan,
 *  its counts and its card are not known yet, and the card's room is held. With
 *  no choice stored the window decides here as it does for the rail itself, by
 *  a container query on the same width. */
export function RailSample() {
  const choice = readRailChoice();
  const look = SAMPLE_LOOK[choice ?? "auto"];
  const row = (icon: ModuleDef["icon"], label: string, place = "") => (
    <div class={`${rowLayout} ${railRowText} ${look.row} px-3 ${place}`}>
      <span class="relative flex shrink-0">
        <ModuleIcon icon={icon} />
      </span>
      <span class={look.label}>{label}</span>
    </div>
  );
  return (
    <div
      data-rail-sample=""
      data-collapsed={choice === "collapsed" ? "" : undefined}
      data-rail-auto={choice === null ? "" : undefined}
      class={railBox}
    >
      <div class={railToggleBox}>
        <div class="flex w-fit items-center px-3 py-2">
          <ModuleIcon icon={choice === "collapsed" ? PanelLeftOpen : PanelLeftClose} />
        </div>
      </div>
      <div class="flex min-h-0 flex-col">
        <div class="-m-1 min-h-0 overflow-hidden p-1">
          <div class={`-m-1 h-27 ${look.room}`} />
          <div class="flex flex-col gap-0.5">
            <For each={RAIL_GROUPS}>
              {(group) => (
                <>
                  <Show when={group.section.heading}>
                    {(heading) => (
                      <RailHeading label={heading()} words={look.words} divider={look.divider} />
                    )}
                  </Show>
                  <For each={group.modules}>{(mod) => row(mod.icon, mod.label)}</For>
                </>
              )}
            </For>
          </div>
        </div>
        <div class="border-border mt-2 shrink-0 border-t pt-2">
          <div class="flex flex-col gap-0.5">
            {row(Gem, `${TIER_LABEL.ivory} plan`, "short:hidden")}
            <For each={FOOTER_MODULES}>{(mod) => row(mod.icon, mod.label)}</For>
          </div>
        </div>
      </div>
    </div>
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
 *   active module, its rows grouped under small-caps heads
 *   ({@link MODULE_SECTIONS}), ending on a footer with the wedding's plan, an
 *   owner's way to the next plan up, and Settings.
 * - Narrow container — a bar fixed to the foot of the screen, in reach of a
 *   thumb: Overview, Guests, Events and Invite, then More. More opens every
 *   module as a grid of tiles in a sheet that rises from the bar, all of them
 *   on one screen with no scrolling, in the rail's groups. The sheet is
 *   `@shared/ui`'s `Dialog` (`MenuSheet`), so focus trapping,
 *   escape-to-close, background scroll lock and `aria-modal` come from the
 *   library; focus goes back to More on close
 *   (`returnFocus`), or to the rail's open module when More has gone with the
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
 * browser remembers the choice (`lib/rail-preference.ts`). Until the host makes
 * one, the rail is icons while the shell is under 72rem, where an open rail
 * would cost the page its second column. Collapsed, every row is still one
 * click away and still marked when active; its label moves into
 * {@link RailTip}. The sheet ignores the choice: a phone has no room to give.
 * So does a phone held sideways (`short` in `global.css`): it always gets the
 * icons, with no toggle, card or plan, and never the bar at the foot.
 *
 * A seat that may open only some modules passes them as `only`. Both surfaces
 * then hold those rows and nothing else: no group heads, wedding card, plan,
 * Settings or More, and no row is locked, since such a seat cannot buy a plan.
 */
export default function ModuleSidebar(props: {
  active: Module;
  weddingId: string;
  /** Names the locked modules' downloads (`cire-budget-<slug>.csv`). */
  weddingSlug: string;
  /** The wedding's plan tier — what decides which rows are locked. */
  tier: Tier;
  /** An owner of this wedding? Only an owner is offered a purchase — the
   *  footer's Upgrade and a locked card's "Upgrade to <Tier>" — and only an
   *  owner's locked cards offer a download: those files are an owner's. */
  canManage: boolean;
  /** Counts for the Guests, Checklist and Vendors rows (`lib/rail-counts.ts`);
   *  a module with no entry shows none, and a locked row never does. */
  counts?: RailCounts;
  /** The wedding card's facts (`lib/rail-card.ts`), drawn on the rail above
   *  its rows on every module but the Overview. `null` until its reads have
   *  answered: the card's room is held, so no row moves when they do. */
  card?: RailCard | null;
  /** The greeting the same card holds on the Overview, whose page already
   *  shows the wedding's facts. */
  welcome?: RailWelcome;
  /** Where the month is set, for a member who may set it. Without it a wedding
   *  with no month yet says so and offers nothing. */
  setMonthLink?: InAppLink;
  /** The modules this seat may open, when it may not open them all. */
  only?: readonly Module[];
  onSelect: (module: Module) => void;
  /** Opens the search palette. Given, the phone's More menu starts with a
   *  Search row in a window narrower than 20rem, where the top bar draws none. */
  onSearch?: () => void;
}) {
  const [settled, setSettled] = createSignal(false);
  onSettled(() => {
    setSettled(true);
  });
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
  const [upgrading, setUpgrading] = createSignal<UpgradeOffer | null>(null);
  let upgradeOpener: HTMLElement | undefined;
  let sheetTrigger: HTMLButtonElement | undefined;

  const [choice, setChoice] = createSignal<RailChoice>(readRailChoice());
  const [cramped, setCramped] = createSignal(false);
  const [short, setShort] = createSignal(false);
  const collapsed = () => short() || (choice() === null ? cramped() : choice() === "collapsed");
  const [moved, setMoved] = createSignal(false);
  const [sliding, setSliding] = createSignal(false);
  const [fitting, setFitting] = createSignal(false);
  const [cardOpen, setCardOpen] = createSignal(false);
  const railTips = () => collapsed() && !cardOpen();
  const navId = createUniqueId();

  const toggleRail = () => {
    const next = !collapsed();
    const chosen = next === cramped() ? null : next ? "collapsed" : "expanded";
    setSliding(true);
    setChoice(chosen);
    setMoved(true);
    writeRailChoice(chosen);
  };

  const slideEnded = () => setSliding(false);

  const offerUpgrade = (offer: UpgradeOffer, opener: HTMLElement | undefined) => {
    upgradeOpener = opener;
    setUpgrading(offer);
  };

  const offeredTier = () => (props.canManage ? nextTier(props.tier) : undefined);

  const endUpgrade = () => {
    setUpgrading(null);
    flush();
    upgradeOpener?.focus();
    upgradeOpener = undefined;
  };

  const current = () => moduleDef(props.active);

  const returnFocus = () =>
    sheetTrigger?.isConnected
      ? sheetTrigger
      : document.querySelector<HTMLElement>('[data-rail] [aria-current="page"]');

  const lockedHere = (module: Module) => !props.only && isModuleLocked(module, props.tier);
  const railGroups = () =>
    props.only ? [{ section: undefined, modules: props.only.map(moduleDef) }] : RAIL_GROUPS;
  const phoneTabs = (): readonly Module[] => props.only ?? PHONE_TABS;

  const inMenu = () => !(PHONE_TABS as readonly Module[]).includes(props.active);
  const moreWord = () => (inMenu() ? current().label : "More");

  const lockedExport = (module: Module): LockedExportSpec | undefined =>
    props.canManage ? lockedExportFor(module) : undefined;

  const welcome = () => (props.active === "overview" ? props.welcome : undefined);
  const card = () => (props.active === "overview" ? undefined : props.card);

  const pill = createSlidingPill(() => props.active);
  const footerPill = createSlidingPill(() => props.active);

  const select = (module: Module) => {
    props.onSelect(module);
    setSheetOpen(false);
  };

  const railRow = (mod: ModuleDef, note?: () => string) => {
    const isActive = () => props.active === mod.id;
    const locked = () => lockedHere(mod.id);
    const count = () => (locked() ? undefined : props.counts?.[mod.id]);
    const hintId = createUniqueId();
    const Body = () => (
      <>
        <span class="relative flex shrink-0">
          <ModuleIcon
            icon={mod.icon}
            class={collapsed() ? "" : isActive() ? "text-gold-mark opacity-80" : "opacity-80"}
          />
          <Show when={collapsed() && count()}>
            <span
              aria-hidden="true"
              data-rail-dot=""
              class="bg-text absolute -top-0.5 -right-0.5 size-1.5 rounded-full"
            />
          </Show>
        </span>
        <span
          data-rail-label=""
          class={
            collapsed()
              ? "w-0 overflow-hidden whitespace-nowrap"
              : `min-w-0 truncate ${moved() ? "rail-label" : ""} ${locked() ? "text-text-muted" : ""}`
          }
        >
          {mod.label}
        </span>
        <Show when={!collapsed() && count()}>
          {(c) => (
            <span class={`ml-auto flex shrink-0 ${moved() ? "rail-label" : ""}`}>
              <RailCount text={c().shown} arrive={settled() && !sliding() && !fitting()} />
            </span>
          )}
        </Show>
        <Show when={!collapsed() && locked() && mod.lock}>
          {(lock) => (
            <span class={`-my-0.5 ml-auto flex shrink-0 ${moved() ? "rail-label" : ""}`}>
              <Chip variant="outline" data-rail-plan-pill="">
                {TIER_LABEL[lock().tier]}
              </Chip>
            </span>
          )}
        </Show>
      </>
    );
    const rowClass = () => `${rowBase} ${railRowText} ${collapsed() ? "" : "gap-3"} relative px-3`;
    return (
      <Show
        when={locked()}
        fallback={
          <RailTip
            enabled={railTips()}
            label={mod.label}
            detail={
              <>
                <span class={tipDetail}>{mod.hint}</span>
                <Show when={note}>{(text) => <span class={tipDetail}>{text()()}</span>}</Show>
                <Show when={count()}>{(c) => <span class={tipDetail}>{c().spoken}</span>}</Show>
              </>
            }
          >
            <TooltipTrigger
              ref={(mod.section === "footer" ? footerPill : pill).item(mod.id)}
              aria-current={isActive() ? "page" : undefined}
              aria-label={count() ? `${mod.label}, ${count()!.spoken}` : undefined}
              title={collapsed() ? undefined : mod.hint}
              onClick={() => props.onSelect(mod.id)}
              class={`${rowClass()} ${isActive() ? railActive : rowIdle}`}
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
          rowClass={`${rowClass()} ${rowLocked}`}
          dwell={!collapsed()}
          tip={railTips()}
          onCardChange={setCardOpen}
          onUpgrade={(row) => offerUpgrade(lockOffer(mod), row)}
          canUpgrade={props.canManage}
          weddingId={props.weddingId}
          weddingSlug={props.weddingSlug}
          lockedExport={lockedExport(mod.id)}
        >
          <Body />
        </LockedRow>
      </Show>
    );
  };

  const sheetTile = (mod: ModuleDef) => {
    const isActive = () => props.active === mod.id;
    const locked = () => lockedHere(mod.id);
    const Body = () => (
      <>
        <Show when={locked()}>
          <Lock aria-hidden="true" strokeWidth={1.75} class="absolute top-2 right-2 size-3" />
        </Show>
        <ModuleIcon
          icon={mod.icon}
          class={isActive() ? "text-gold-mark" : locked() ? "" : "text-gold-dim"}
        />
        <span data-rail-label="" class={locked() ? "text-text-muted" : ""}>
          {mod.label}
        </span>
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
              offerUpgrade(lockOffer(mod), sheetTrigger);
            }}
            canUpgrade={props.canManage}
          >
            <Body />
          </LockedRow>
        </Show>
      </li>
    );
  };

  const planName = () => `${TIER_LABEL[props.tier]} plan`;

  let scrollEl: HTMLDivElement | undefined;
  createEffect(
    () => [props.active, collapsed(), short()] as const,
    () => {
      const row = scrollEl?.querySelector('[aria-current="page"]');
      if (!scrollEl || !row) return;
      const box = scrollEl.getBoundingClientRect();
      const at = row.getBoundingClientRect();
      if (box.height === 0) return;
      const below = at.bottom - (box.bottom - SCROLL_FADE_PX);
      const above = at.top - box.top;
      if (below > 0) scrollEl.scrollTop += below;
      else if (above < 0) scrollEl.scrollTop += above;
    },
  );

  let narrowProbe: HTMLElement | undefined;
  let crampedProbe: HTMLElement | undefined;
  let shortProbe: HTMLElement | undefined;
  const drawn = (el: HTMLElement | undefined) => (el?.offsetWidth ?? 0) > 0;
  const fitWindow = () => {
    const next = { cramped: drawn(crampedProbe), short: drawn(shortProbe) };
    if (next.cramped === untrack(cramped) && next.short === untrack(short)) return;
    setCramped(next.cramped);
    setShort(next.short);
    setMoved(false);
  };
  onSettled(() => {
    fitWindow();
    if (!narrowProbe || !crampedProbe || !shortProbe) return;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      setFitting(true);
      try {
        fitWindow();
        flush();
      } finally {
        setFitting(false);
      }
      const box = entries.find((entry) => entry.target === narrowProbe)?.contentRect;
      if (!box) return;
      const shown = box.width > 0 || box.height > 0;
      setNarrow(shown);
      setProbed(true);
      if (!shown) setSheetOpen(false);
    });
    for (const probe of [narrowProbe, crampedProbe, shortProbe]) observer.observe(probe);
    return () => observer.disconnect();
  });

  return (
    <>
      <div
        data-rail=""
        data-collapsed={collapsed() ? "" : undefined}
        data-sliding={sliding() ? "" : undefined}
        onTransitionEnd={slideEnded}
        class={`${railBox} ${
          sliding() ? "transition-[width] duration-(--dur-base) ease-(--ease-in-out)" : ""
        }`}
      >
        <div class={railToggleBox}>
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
        <nav id={navId} aria-label="Wedding modules" class="flex min-h-0 flex-col">
          <div
            ref={scrollEl}
            data-rail-scroll=""
            class="scroll-edge-timeline -m-1 min-h-0 scroll-pt-1 scroll-pb-[calc(var(--ui-scroll-edge-size,1rem)+0.25rem)] [scrollbar-width:none] overflow-y-auto overscroll-contain p-1 [&::-webkit-scrollbar]:hidden"
          >
            <div
              data-rail-card-room=""
              class={`-m-1 overflow-clip p-1 ${
                props.only ? "h-2" : collapsed() ? "low:h-2 h-27" : "h-27"
              }`}
            >
              <Show when={!props.only}>
                <RailCardBox
                  welcome={welcome()}
                  card={card()}
                  collapsed={collapsed()}
                  pressed={moved()}
                  tips={!cardOpen()}
                  setMonthLink={props.setMonthLink}
                />
              </Show>
            </div>
            <div ref={pill.track} class="relative flex flex-col gap-0.5">
              <RailPill style={pill.style()} />
              <For each={railGroups()}>
                {(group) => (
                  <>
                    <Show when={group.section?.heading}>
                      {(heading) => (
                        <RailHeading
                          label={heading()}
                          words={collapsed() ? "sr-only" : moved() ? "rail-label" : ""}
                          divider={collapsed() ? "" : "hidden"}
                        />
                      )}
                    </Show>
                    <For each={group.modules}>{(mod) => railRow(mod)}</For>
                  </>
                )}
              </For>
            </div>
            <div
              aria-hidden="true"
              data-rail-fade=""
              class="bg-bg supports-[animation-timeline:scroll()]:after:scroll-edge-fade-end pointer-events-none sticky bottom-0 h-0"
            />
          </div>
          <Show when={!props.only}>
            <div class="border-border mt-2 shrink-0 border-t pt-2">
              <div ref={footerPill.track} class="relative flex flex-col gap-0.5">
                <RailPill style={footerPill.style()} />
                <RailTip enabled={railTips()} label={planName()}>
                  <TooltipTrigger
                    data-rail-plan=""
                    class={`${rowLayout} ${railRowText} ${collapsed() ? "" : "gap-3"} text-text-muted short:hidden cursor-default px-3`}
                    render={(attrs) => <div {...unreferenced(attrs)} />}
                  >
                    <ModuleIcon icon={Gem} class={collapsed() ? "" : "opacity-80"} />
                    <span
                      data-rail-label=""
                      class={
                        collapsed()
                          ? "w-0 overflow-hidden whitespace-nowrap"
                          : `flex min-w-0 items-center gap-1.5 whitespace-nowrap ${moved() ? "rail-label" : ""}`
                      }
                    >
                      {planName()}
                      <Show when={!collapsed() && offeredTier()}>
                        {(tier) => (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              aria-label={`Upgrade to the ${TIER_LABEL[tier()]} plan`}
                              onClick={(event) =>
                                offerUpgrade(planOffer(tier(), props.active), event.currentTarget)
                              }
                              class={proseLinkClass()}
                            >
                              Upgrade
                            </button>
                          </>
                        )}
                      </Show>
                    </span>
                  </TooltipTrigger>
                </RailTip>
                <For each={FOOTER_MODULES}>{(mod) => railRow(mod, planName)}</For>
              </div>
            </div>
          </Show>
        </nav>
      </div>

      <span
        ref={narrowProbe}
        aria-hidden="true"
        class="short:hidden pointer-events-none invisible absolute size-px @2xl/shell:hidden"
      />
      <span
        ref={crampedProbe}
        aria-hidden="true"
        class="pointer-events-none invisible absolute size-px @6xl/shell:hidden"
      />
      <span
        ref={shortProbe}
        aria-hidden="true"
        class="short:block pointer-events-none invisible absolute hidden size-px"
      />
      <Show when={narrow()}>
        <Portal>
          <nav
            aria-label="Main modules"
            data-tab-bar=""
            class="border-border bg-bg/95 fixed inset-x-0 bottom-0 z-30 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
          >
            <ul
              class={`mx-auto grid h-(--tabbar-h) max-w-lg px-1 ${props.only ? "auto-cols-fr grid-flow-col" : "grid-cols-[repeat(5,minmax(min-content,1fr))]"}`}
            >
              <For each={phoneTabs()}>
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
                        <span class={tabWord}>{mod.label}</span>
                      </button>
                    </li>
                  );
                }}
              </For>
              <Show when={!props.only}>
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
                    <span aria-hidden="true" class={tabWord}>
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
                        returnFocus={returnFocus}
                      >
                        <nav
                          aria-label="All wedding modules"
                          class="flex flex-col gap-4 px-4 pt-3 pb-5"
                        >
                          <Show when={props.onSearch}>
                            {(search) => (
                              <button
                                type="button"
                                onClick={() => {
                                  setSheetOpen(false);
                                  search()();
                                }}
                                class={`${menuRow} ${menuTileIdle} min-[20rem]:hidden`}
                              >
                                <ModuleIcon icon={Search} class="text-gold-dim" />
                                Search
                              </button>
                            )}
                          </Show>
                          <For each={SHEET_GROUPS}>
                            {(group) => {
                              const headId = createUniqueId();
                              return (
                                <div class="flex flex-col gap-2">
                                  <Show when={group.section.heading}>
                                    {(heading) => (
                                      <Eyebrow as="h3" tone="muted" id={headId} class="mx-1">
                                        {heading()}
                                      </Eyebrow>
                                    )}
                                  </Show>
                                  <ul
                                    aria-labelledby={group.section.heading ? headId : undefined}
                                    class="grid grid-cols-4 gap-2 max-[20rem]:grid-cols-2"
                                  >
                                    <For each={group.modules}>{(mod) => sheetTile(mod)}</For>
                                  </ul>
                                </div>
                              );
                            }}
                          </For>
                        </nav>
                      </MenuSheet>
                    </Loading>
                  </Show>
                </li>
              </Show>
            </ul>
          </nav>
        </Portal>
      </Show>

      <Show when={upgrading()}>
        {(offer) => (
          <Portal>
            <UpgradeDialog
              open
              weddingId={props.weddingId}
              tier={offer().tier}
              module={offer().module}
              title={offer().title}
              blurb={offer().blurb}
              onClose={endUpgrade}
            />
          </Portal>
        )}
      </Show>
    </>
  );
}
