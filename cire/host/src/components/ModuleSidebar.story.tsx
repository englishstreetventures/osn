import { epochMilliseconds } from "@shared/temporal/now";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";

import type { Module } from "../lib/dashboard-route";
import { vendorListOpen } from "../lib/module-nav";
import type { RailCard } from "../lib/rail-card";
import type { RailCounts } from "../lib/rail-counts";
import { TIER_LABEL, type Tier, TIERS } from "../lib/tiers";
import ModuleSidebar from "./ModuleSidebar";

/**
 * Rendered by the component lab (`bun run dev:lab`) — a story living next to
 * the component it exercises rather than in `tools/lab`. Nothing imports this
 * file at build time; the lab finds it by glob.
 *
 * It exists for the locked rows. The unit tier runs in happy-dom, which applies
 * no stylesheet and computes no layout, so what it can prove about them stops
 * at the DOM: that a timer fired, that a class is on an element, that a handler
 * did not run. What it cannot reach is whether the thing behaves — whether the
 * card lands beside the rail or over it, whether a three-second dwell reads as
 * deliberate intent or as a broken button, and whether changing the tier
 * actually flips the rows. The last of those is not hypothetical: it is how the
 * `Show`-instead-of-a-ternary defect in `ModuleSidebar.tsx` was found, having
 * passed every test in the suite.
 *
 * **This bench cannot judge colour.** The lab does not resolve the portal's
 * colour ramp — every row here reports the same computed `color`, `text-gold-ink`
 * included, because the utilities for cire's `@theme` aliases are not emitted
 * into the stylesheet this page ends up using. Layout, placement, timing and
 * interaction are real; the fade is not, and `text-text-faint` looks like
 * `text-text-muted` here while differing in the app. Judge the fade in the
 * portal, at `https://<branch>.host.cire.localhost`.
 *
 * **The portal's stylesheet is deliberately NOT imported here.** A story file
 * must not import a stylesheet that declares a global `:root`, because the lab
 * imports every story module to build its sidebar — so such a block lands on
 * the page whatever story is open, and the last one loaded re-themes the whole
 * lab rather than this one bench. `cire/host`'s ramp maps the `--ui-*` contract
 * onto the portal's colours, so importing it here left every other story
 * rendering `@shared/ui` in cire's light palette, deaf to the light · dark
 * toggle. What this bench gives up by not importing it is the portal's shapes
 * and spacing; what it keeps is layout, placement, timing and interaction,
 * which is what it exists for.
 *
 * See `wiki/conventions/component-lab.md` and `wiki/cire/cire-entitlements.md`.
 */
export const meta = { title: "cire/host/ModuleSidebar", layout: "padded" as const };

const RAIL_IN_LAB = `
  .lab-shell { --rail-text: 0.82rem; --rail-row-py: 0.5rem; --strip-h: 1.75rem; }
  .lab-shell > div { --rail-w: 14rem; }
  .lab-shell > div:has([data-collapsed]) { --rail-w: 2.625rem; }
  .lab-shell [data-rail] { display: flex; }
  .lab-shell [data-rail] ~ span { display: none; }
`;

function Shell(props: { width: string; wide?: boolean; children: JSX.Element }) {
  return (
    <div class={`@container/shell ${props.wide ? "lab-shell" : ""}`} style={{ width: props.width }}>
      {props.wide ? <style>{RAIL_IN_LAB}</style> : null}
      <div class="flex gap-8">{props.children}</div>
    </div>
  );
}

function Guidance(props: { children: JSX.Element }) {
  return (
    <p class="font-body text-text-muted text-ui-sm leading-ui-normal max-w-prose">
      {props.children}
    </p>
  );
}

interface Args {
  /** The wedding's plan tier. Gold unlocks every locked row; Vendors is open on
   *  each plan, and Crimson gives it a list to count. */
  tier: Tier;
}

const controls = { tier: { kind: "select", options: TIERS } } as const;

const COUNTS: RailCounts = {
  guests: { shown: "84/120", spoken: "84 of 120 replied" },
  checklist: { shown: "6 due", spoken: "6 tasks due within 14 days" },
  vendors: { shown: "3 to book", spoken: "3 services to book" },
};

const countsOn = (tier: Tier): RailCounts =>
  vendorListOpen(tier) ? COUNTS : { guests: COUNTS.guests, checklist: COUNTS.checklist };

const CARD: RailCard = {
  countdown: { kind: "event", days: 142, name: "Ceremony", date: "2027-03-20" },
  replies: { responded: 84, invited: 120 },
};

const NO_COUNTDOWN: RailCard = { ...CARD, countdown: { kind: "none" } };

const SET_MONTH = { href: "#set-a-month", onOpen: () => {} };

/**
 * The wide surface. Every gated row starts locked, which is what a wedding on
 * Ivory, the free tier, sees. Vendors is not one of them: every plan opens it.
 *
 * Rest a pointer on a locked row for three seconds, or click it, or tab to it
 * and press Enter. Each opens the same card, which names the tier that
 * includes the module. A press moves focus into the card; Tab carries on from
 * its last button to the next row, and Escape comes back to the row. A resting
 * pointer opens a preview that takes no focus and goes when the pointer does.
 */
export const Rail = {
  args: { tier: "ivory" } satisfies Args,
  controls,
  render: (args: Args) => {
    const [active, setActive] = createSignal<Module>("overview");
    return (
      <div class="flex flex-col gap-5">
        <Guidance>
          Dwell three seconds on a locked row, click it, or tab to it and press Enter. Clicking
          navigates nowhere and clicking again closes the card — that is the whole response. From
          the keyboard, Enter lands on Upgrade, Tab moves on to the next row and Escape comes back.
          Raise the tier in the panel and the rows it includes go back to being ordinary nav
          buttons. The toggle above Overview collapses the rail to its icons: each row then shows
          its label beside it on hover or focus, and a locked row opens its card on a press and
          closes it on the next. The rows will not look faded here: the lab does not resolve the
          portal's colour ramp, so judge the fade in the portal itself.
        </Guidance>
        <Shell width="60rem" wide>
          <ModuleSidebar
            weddingId="wed_test"
            weddingSlug="test-wedding"
            canManage={false}
            active={active()}
            tier={args.tier}
            counts={countsOn(args.tier)}
            card={CARD}
            onSelect={setActive}
          />
          <div class="border-border text-text-muted font-body text-ui-sm tracking-ui-wider flex min-h-64 flex-1 items-center justify-center rounded-sm border border-dashed uppercase">
            {active()}
          </div>
        </Shell>
      </div>
    );
  },
};

/**
 * Every plan at once, expanded. A locked row names the plan that opens it,
 * Gold, in a small pill at its right; an open Guests or Checklist row shows its
 * count there instead, and Vendors its count on Crimson, the plan with a list to
 * count. A locked row never shows a count. Collapse any rail with its toggle: the pills go, and a
 * counted row keeps a dot on its icon, its count in its tooltip.
 */
export const Tiers = {
  render: () => {
    const [active, setActive] = createSignal<Module>("overview");
    return (
      <div class="flex flex-col gap-5">
        <Guidance>
          Ivory, Gold and Crimson side by side. The pills name the plan each locked row needs; the
          counts sit where a pill would on the rows the plan opens.
        </Guidance>
        <div class="flex gap-10">
          {TIERS.map((tier) => (
            <div class="flex flex-col gap-3">
              <p class="font-body text-text-muted text-ui-sm">{TIER_LABEL[tier]}</p>
              <Shell width="15rem" wide>
                <ModuleSidebar
                  weddingId={`wed_${tier}`}
                  weddingSlug="test-wedding"
                  canManage
                  active={active()}
                  tier={tier}
                  counts={countsOn(tier)}
                  onSelect={setActive}
                />
              </Shell>
            </div>
          ))}
        </div>
      </div>
    );
  },
};

/**
 * The wedding card in each of its states, off the Overview. Open Overview on
 * any rail: the same card greets the host over today's date, and no row moves;
 * open another module and the wedding's facts are back. Collapse a rail: the
 * card becomes the day count, or the month over its year, at the same height,
 * so no icon moves, and says the rest in its tooltip.
 */
export const WeddingCard = {
  render: () => {
    const states: { name: string; card: RailCard | null; owner?: boolean }[] = [
      { name: "An event ahead", card: CARD },
      {
        name: "A long event name",
        card: {
          ...CARD,
          countdown: {
            kind: "event",
            days: 142,
            name: "Ceremony and blessing at the old boathouse down by the river",
            date: "2027-03-20",
          },
        },
      },
      { name: "Nobody invited", card: { ...CARD, replies: null } },
      {
        name: "Today",
        card: {
          ...CARD,
          countdown: { kind: "event", days: 0, name: "Ceremony", date: "2027-03-20" },
        },
      },
      {
        name: "The month alone",
        card: { ...CARD, countdown: { kind: "month", month: "2027-06" } },
      },
      { name: "No month, an owner", card: NO_COUNTDOWN, owner: true },
      { name: "No month, a co-host", card: NO_COUNTDOWN },
      { name: "Reads still out", card: null },
    ];
    return (
      <div class="flex flex-wrap gap-10">
        {states.map((state, i) => {
          const [active, setActive] = createSignal<Module>("events");
          return (
            <div class="flex flex-col gap-3">
              <p class="font-body text-text-muted text-ui-sm">{state.name}</p>
              <Shell width="15rem" wide>
                <ModuleSidebar
                  weddingId={`wed_card_${i}`}
                  weddingSlug="test-wedding"
                  canManage={state.owner ?? false}
                  active={active()}
                  tier="gold"
                  counts={countsOn("gold")}
                  card={state.card}
                  welcome={{ name: "Priya Raman", now: epochMilliseconds() }}
                  setMonthLink={state.owner ? SET_MONTH : undefined}
                  onSelect={setActive}
                />
              </Shell>
            </div>
          );
        })}
      </div>
    );
  },
};

/**
 * The narrow surface — the phone. Switch the viewport to **phone** and the
 * container query hands over to the sheet on its own.
 *
 * This surface has no dwell at all: a touch has no hover, and an open card
 * stands down the sheet's focus trap, so the card opens on a tap, a click or
 * Enter only. The sheet's nav also scrolls, which is why the card is
 * portalled — an in-flow one would be clipped by the row's own container.
 */
export const Sheet = {
  args: { tier: "ivory" } satisfies Args,
  controls,
  render: (args: Args) => {
    const [active, setActive] = createSignal<Module>("overview");
    return (
      <div class="flex flex-col gap-5">
        <Guidance>
          Open Modules, then tap the locked Registry tile. On Ivory, Guests beside it is open for
          contrast — one navigates and closes the sheet, the other offers Gold and leaves it open.
          Stories are not framed, so the sheet's fixed panel lands over the lab's own chrome — use{" "}
          <strong>open</strong> for the clean view.
        </Guidance>
        <Shell width="22rem">
          <ModuleSidebar
            weddingId="wed_test"
            weddingSlug="test-wedding"
            canManage={false}
            active={active()}
            tier={args.tier}
            onSelect={setActive}
          />
        </Shell>
      </div>
    );
  },
};
