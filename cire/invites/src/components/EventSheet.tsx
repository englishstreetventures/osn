import Button from "@cire/ui/button";
import { bandSlope, readsLinearEasing, settleCurve } from "@shared/ui/lib/spring";
import { createEffect, createSignal, createUniqueId, flush, onCleanup, Show, omit } from "solid-js";

import { motionScale } from "../lib/motion-scale";
import { AnimatedModal } from "./AnimatedModal";
import { DetailsPanel } from "./DetailsPanel";
import { moveFocus, pressedByPointer } from "./quiet-focus";
import { RsvpPanel, type RsvpPanelProps } from "./RsvpPanel";
import {
  bandOffset,
  beginsBand,
  beginsDrag,
  clampOffset,
  pastSlop,
  shouldCommit,
  startsInside,
  velocityOf,
  type SwipeSample,
} from "./sheet-swipe";
import type { EventSummary } from "./types";

/** The sheet's two panels: everything about the event, and the reply to it. */
export type EventPanel = "details" | "rsvp";

type RsvpData = Omit<RsvpPanelProps, "event" | "onClose" | "active" | "onBusyChange">;

interface EventSheetProps extends RsvpData {
  event: EventSummary;
  /**
   * The panel the sheet opens on — the one whose button the guest pressed.
   * Read once: after that the guest moves between the panels, and the page
   * mounts a fresh sheet for every open, so nothing carries over between opens.
   */
  panel: EventPanel;
  /** Origin used to stamp the calendar invite's "Invite:" link. */
  siteUrl: string;
  /**
   * "Details"-section tone map (`sectionVars(theme, "details")`) so the sheet
   * follows the events section it belongs to — see AnimatedModal.themeVars.
   */
  themeVars?: Record<string, string>;
  /**
   * Any invited member of the household has a reply on file for this event.
   * Past the deadline it keeps the details' way into the read-only form, the
   * badge relabelled "View your RSVP"; with none, the form is out of reach.
   */
  replied?: boolean;
  onClose: () => void;
}

function otherPanel(panel: EventPanel): EventPanel {
  return panel === "details" ? "rsvp" : "details";
}

function without(panels: ReadonlySet<EventPanel>, panel: EventPanel): ReadonlySet<EventPanel> {
  const next = new Set(panels);
  next.delete(panel);
  return next;
}

const TITLE =
  "font-display text-text text-ui-md min-[380px]:text-ui-lg wrap-break-word hyphens-auto leading-ui-tight font-light italic";

const BADGE_LABEL =
  "transition-badge-settle col-start-1 row-start-1 flex items-center justify-center gap-2";

interface Touch {
  id: number;
  x0: number;
  y0: number;
  samples: SwipeSample[];
  state: "pending" | "dragging" | "banding" | "caught" | "refused";
  dx: number;
  width: number;
  catchX?: number;
  catchY?: number;
  held?: boolean;
  commit?: boolean;
  paint?: Paint;
}

type Paint = (x: number, dragging?: boolean) => void;

type SwipePhase = "idle" | "dragging" | "banding" | "caught" | "springing";

interface Settle {
  lead: HTMLElement | undefined;
  kind: "swipe" | "band";
  commit: boolean;
  dropped: boolean;
  paint: Paint;
}

/**
 * One dialog per event holding two panels side by side in the guest's mind:
 * the event's details on the start side, its RSVP form on the end side, in the
 * order of the event card's buttons. The sheet's bar, which stays put while the
 * panel scrolls under it ({@link AnimatedModal}'s `toolbar`), holds the event's
 * name as the title, then a badge that moves to the other panel without
 * closing anything — "Give RSVP →" on the details, "← See details" on the
 * form, each arrow pointing the way the guest can also swipe — then the close
 * button. The badge's words follow a swipe's finger rather than changing when
 * the panels land. The panels carry no title of their own.
 *
 * ## One title per panel
 *
 * The bar holds two titles, the details' and the form's, and shows the one for
 * the panel on screen. Each reads as the event's name and says its panel's name
 * to assistive technology only — "Details, Mehndi", "Respond, Mehndi" ("Your
 * RSVP, Mehndi" past the deadline) — and the dialog takes its name from the one
 * shown. Two elements rather than one relabelled, because a switch moves focus
 * to the arriving panel's title: focus sent to the element already holding it
 * is no move, and nothing would be announced.
 *
 * ## A panel mounts the first time it is asked for and stays mounted
 *
 * The other one is `hidden`, never disposed. That is what keeps a half-given
 * reply across a look at the details: the form's state lives in the one
 * `RsvpPanel` instance the sheet ever builds. And it is what keeps the
 * details' consent-gated embeds — the map and the moodboard — from loading for
 * a guest who opened the form and never pressed or swiped toward the details.
 *
 * ## When the guest may move
 *
 * From the details whenever RSVPs are open, and past the deadline only for a
 * household with a reply on file (the badge reads "View your RSVP"); with
 * none there is no badge and no swipe, and if focus was on the badge as it
 * went it moves to the details' title. From the form whenever it is not busy:
 * not while a save is in flight, nor while the sheet closes itself on a saved
 * reply, when the badge is disabled. One rule, {@link EventSheet}'s
 * `leavable`, gates the badge and the swipe alike.
 *
 * ## One height
 *
 * The sheet keeps one height whichever panel shows and whatever it holds:
 * {@link AnimatedModal} sets it from the viewport alone, and a panel taller
 * than that scrolls inside it. So a switch never moves the
 * sheet's edge, in either direction, and nor does a form that grows as the
 * guest answers. Nothing is measured, which matters here: the details' height
 * cannot be known without mounting them, and mounting them would load the
 * consent-gated embeds for a guest who never asked.
 *
 * The RSVP panel's wrapper, and the panels' own wrapper around it, grow to
 * fill the scrollport, and the form's action bar sits at the foot of its
 * column, so the bar is on the sheet's bottom edge however short the form is.
 * The details wrapper does not grow: nothing in it sits at a foot. It carries
 * the sheet's bottom padding itself, so the scrollport has none for either
 * panel, and the action bar — a sticky box, which keeps inside its
 * scrollport's padding — reaches the edge even while a swipe draws the form
 * in beside the details.
 *
 * ## The badge
 *
 * One button, whose two labels — the details' and the form's — share one grid
 * cell, so it is always as wide as the wider. The one for the panel on screen
 * shows; the other waits outside the window the cell clips to, transparent
 * and `aria-hidden`, so the button's name is "Give RSVP", "See details" or
 * "View your RSVP" and never both. A press goes to the other panel. A custom
 * property on the button, `--badge-progress`, is 0 on the details and 1 on
 * the form, and the labels move on it like a ticker, the way the panels go:
 * toward the form the details' words leave by the start as the form's come in
 * from the end, a whole label's width apart, fading as they go. It has one
 * writer,
 * `setBadgeProgress`: as the badge is built, from the panel on screen, so a
 * sheet opened on the form does not fade its words in; on every switch, when
 * the words ease on the panels' `--dur-base` (`transition-badge-settle`); and during a
 * swipe and its settle, which write the panels' share of their width on every
 * frame with the easing off (`data-dragging`), held between 0 and 1, and at
 * rest the value there. Inline `transform`s rather than Tailwind's
 * `translate-x-*`, which writes the separate `translate` property: one
 * transition list then covers the opacity and the slide.
 *
 * ## The switch
 *
 * Everything that matters happens at once, on the press: the panel swaps, the
 * scroll goes back to the top, and focus moves to the new panel's title in the
 * bar, whose words say which panel it is. After a tap, a click or a swipe that
 * move is quiet (`quiet-focus.ts`): nobody reached the title by keyboard, and a
 * ring on it would read as the title being selected. A key press keeps the
 * ring, so a keyboard user sees where focus went. The motion runs after and
 * changes nothing a guest can act on:
 *
 * - The new panel slides the last 1.5rem in from its own side as it fades in
 *   (`animate-panel-from-*` in `global.css`). A CSS animation restarts each
 *   time its element goes from `display: none` to shown, so no script times
 *   it. The panel the sheet opens on gets no class until the first switch, or
 *   it would play on top of the sheet's own entry.
 * - Until the slide settles the new panel takes no pointer input: it is still
 *   transparent, and a second tap of a double tap would otherwise land on
 *   whatever control sits under the badge just pressed. The badge ignores
 *   such a tap too (`pressBadge`), since it sits in the same place on both
 *   panels and would go straight back. And the panels' wrapper clips
 *   sideways overflow,
 *   because the sliding RSVP panel carries its full-bleed action bar past the
 *   scrollport's edge and would flash a horizontal scrollbar. Only then:
 *   clipped all the time, the wrapper would also hide a real overflow inside a
 *   panel.
 *
 * Under `prefers-reduced-motion` the global clamp cuts the slide to 0.01ms,
 * so the switch is instant.
 *
 * ## The swipe
 *
 * A touch that moves sideways toward the other panel drags both: the one on
 * screen follows the finger, and the other is drawn beside it, a panel's width
 * away, where it will rest under the bar. The decisions — when a touch is a
 * swipe, how far it may go, whether a release carries on or springs back — are
 * `sheet-swipe.ts`'s; this component only moves the boxes. The bar is no part
 * of either panel, so it never moves with them and a touch on it starts no
 * swipe.
 *
 * - Touch only. A mouse drag on a desktop is text selection.
 * - The wrapper is `touch-action: pan-y pinch-zoom`, so the browser keeps the
 *   vertical scroll and the zoom and leaves sideways movement to us; a touch
 *   it takes for a scroll arrives here as `pointercancel` and springs back.
 * - Not while the guest has pinch-zoomed in. A sideways drag then pans the
 *   zoomed view, which a guest who zoomed to read needs, so the wrapper goes
 *   back to `touch-action: auto` and the swipe stands down; the badge still
 *   moves between the panels.
 * - A touch in a text field, or in a box that scrolls sideways of its own
 *   (the dietary chips, the moodboard), belongs to that, not to the sheet.
 * - The arriving panel is held to the height it will have at rest, from where
 *   the panels start under the bar to the sheet's bottom edge, so the form's
 *   action bar is drawn where it will rest rather than under a short form,
 *   which would drop to the edge as the form landed.
 * - The arriving panel is `inert` until it has arrived, and its entry slide
 *   is suppressed (`quiet`) for as long as it is on screen: it is already in
 *   place, and adding the animation class to a shown element would play it.
 *   That holds for the panel under the finger too, when it arrived by an
 *   earlier swipe and the guest is now swiping it away.
 * - Both panels are `will-change: transform` while they move, so the drag
 *   moves two composited layers rather than repainting the sheet each frame.
 * - The badge's words move with the panels, by the share of their width they
 *   have covered (see "The badge").
 * - Past either end — back past where the drag started, or beyond the other
 *   panel's rest — the panels follow the finger on a rubber band
 *   (`rubberBand`): they give less the further it goes, as content dragged
 *   past its end does on iOS, rather than stopping dead.
 * - A sideways pull toward the side with no panel is a band of its own: the
 *   panel on screen gives a little under the finger and springs back. It
 *   draws nothing in — the other panel is never mounted for it, so a pull
 *   loads no map or board the guest swiped away from.
 * - Released, both panels spring to their resting places, starting at the
 *   speed the finger had, so a flick carries on rather than braking and a
 *   slow release does not jump. The spring is a CSS transition: at release
 *   `settleCurve` samples a critically damped spring from that speed into a
 *   `linear()` easing, and the rail and the badge carry its time and easing
 *   (`--swipe-settle-time`, `--swipe-settle-ease`) while `data-settling` is
 *   on them, so the panels and the badge's words ride one curve. The time is
 *   stretched by `--motion-scale`, and the reduced-motion clamp cuts it to
 *   0.01ms, so the panels land at once. A committed swipe then switches
 *   exactly as the badge does, less the slide.
 * - A touch on a settling swipe catches it: the panels stop where they are on
 *   screen (their computed transform, read mid-transition) under the finger,
 *   which drags on from there. A catch that turns out to be a tap, a held
 *   finger or a vertical scroll lets the settle go on to where it was going.
 *   The click such a tap fires is swallowed — it would land on whatever the
 *   moving panel had under the finger — and only that click: the one within
 *   300ms of the finger lifting and within the slop of where it lifted,
 *   matched by time and place, not by pointer, as Safari's `click` carries
 *   none. A catch that becomes a drag fires no click and swallows nothing. A band's settle, or a swipe's inside its
 *   rubber band, is not caught: there the panels and the finger are not one to
 *   one.
 */
export function EventSheet(props: EventSheetProps) {
  const rsvp = omit(props, "event", "panel", "siteUrl", "themeVars", "replied", "onClose");

  const [active, setActive] = createSignal<EventPanel>(props.panel);
  const [shown, setShown] = createSignal<ReadonlySet<EventPanel>>(new Set([props.panel]));
  const [switched, setSwitched] = createSignal(false);
  const [entering, setEntering] = createSignal<EventPanel | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [gesture, setGesture] = createSignal<{ target: EventPanel } | null>(null);
  const [quiet, setQuiet] = createSignal<ReadonlySet<EventPanel>>(new Set());
  const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
  const [zoomed, setZoomed] = createSignal((viewport?.scale ?? 1) > 1);

  const titleIds = {
    details: createUniqueId(),
    rsvp: createUniqueId(),
  } satisfies Record<EventPanel, string>;
  const titles = {} as Record<EventPanel, HTMLHeadingElement>;
  const wrappers: Partial<Record<EventPanel, HTMLDivElement>> = {};
  let scroller: HTMLDivElement | undefined;
  let rail: HTMLDivElement | undefined;
  let badgeEl: HTMLButtonElement | undefined;
  let switchToken = 0;

  const rsvpReachable = () => rsvp.closed !== true || props.replied === true;
  const leavable = () => (active() === "details" ? rsvpReachable() : !busy());

  createEffect(rsvpReachable, (reachable, wasReachable) => {
    const withdrawn = wasReachable === true && !reachable;
    if (!withdrawn || active() !== "details") return;
    const focused = document.activeElement;
    if (!focused || focused === document.body) titles.details.focus();
  });

  async function settleEntry(token: number, slide: readonly Animation[]) {
    await Promise.allSettled(slide.map((a) => a.finished));
    if (token === switchToken) setEntering(null);
  }

  function show(next: EventPanel, arrived = false, quietly = arrived) {
    if (next === active() || (!arrived && (gesture() || moving()))) return;
    const token = ++switchToken;
    const leaving = active();

    setShown((panels) => new Set(panels).add(next));
    setSwitched(true);
    setGesture(null);
    setQuiet((panels) => without(panels, leaving));
    if (!arrived) setEntering(next);
    setActive(next);
    flush();

    if (scroller) scroller.scrollTop = 0;
    moveFocus(titles[next], quietly, { preventScroll: true });

    if (!arrived) {
      const panel = wrappers[next];
      const slide = panel && typeof panel.getAnimations === "function" ? panel.getAnimations() : [];
      void settleEntry(token, slide);
    }
  }

  if (viewport) {
    const readZoom = () => setZoomed(viewport.scale > 1);
    viewport.addEventListener("resize", readZoom);
    onCleanup(() => viewport.removeEventListener("resize", readZoom));
  }

  let touch: Touch | null = null;
  const [phase, setPhase] = createSignal<SwipePhase>("idle");
  const moving = () => phase() !== "idle";
  let settle: Settle | null = null;
  let disposed = false;

  // WARNING: Safari's `click` is a plain MouseEvent with no `pointerId`; match the swallowed click by time and place.
  let swallowArmed = false;
  let swallowAt: { x: number; y: number } | null = null;
  let swallowToken = 0;
  let swallowTimer: ReturnType<typeof setTimeout> | undefined;
  function armSwallow() {
    swallowToken++;
    clearTimeout(swallowTimer);
    swallowArmed = true;
    swallowAt = null;
  }
  function disarmSwallow() {
    clearTimeout(swallowTimer);
    swallowArmed = false;
    swallowAt = null;
  }
  function awaitSwallowed(x: number, y: number) {
    const token = swallowToken;
    swallowAt = { x, y };
    clearTimeout(swallowTimer);
    swallowTimer = setTimeout(() => {
      if (token === swallowToken) disarmSwallow();
    }, 300);
  }
  function swallowClick(e: MouseEvent) {
    if (!swallowArmed || !swallowAt) return;
    if (pastSlop(e.clientX - swallowAt.x, e.clientY - swallowAt.y)) return;
    disarmSwallow();
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  onCleanup(() => {
    disposed = true;
    clearTimeout(swallowTimer);
    rail?.removeEventListener("click", swallowClick, true);
    rail?.removeEventListener("pointerdown", onPointerDown);
    rail?.removeEventListener("pointermove", onPointerMove);
    rail?.removeEventListener("pointerup", onPointerEnd);
    rail?.removeEventListener("pointercancel", onPointerEnd);
  });

  const incomingSide = (target: EventPanel) => (target === "rsvp" ? 1 : -1);

  const restOf = (panel: EventPanel) => (panel === "details" ? 0 : 1);

  function setBadgeProgress(progress: number, dragging: boolean) {
    if (!badgeEl) return;
    badgeEl.toggleAttribute("data-dragging", dragging);
    badgeEl.style.setProperty("--badge-progress", String(progress));
  }

  createEffect(
    active,
    (panel) => {
      setBadgeProgress(restOf(panel), false);
    },
    { defer: true },
  );

  function painter(width: number): Paint | null {
    const from = active();
    const target = gesture()?.target;
    const current = wrappers[from];
    const incoming = target && wrappers[target];
    if (!target || !current || !incoming) return null;
    const side = incomingSide(target);
    return (dx, dragging = true) => {
      current.style.transform = `translateX(${dx}px)`;
      incoming.style.transform = `translateX(${dx + side * width}px)`;
      setBadgeProgress(Math.min(1, Math.max(0, restOf(from) - dx / width)), dragging);
    };
  }

  const settling = () => [rail, badgeEl].filter((el) => el !== undefined);

  function endSettle() {
    for (const el of settling()) {
      el.removeAttribute("data-settling");
      el.style.removeProperty("--swipe-settle-time");
      el.style.removeProperty("--swipe-settle-ease");
    }
  }

  function spring(
    kind: Settle["kind"],
    commit: boolean,
    from: number,
    to: number,
    velocity: number,
    lead: HTMLElement | undefined,
    paint: Paint,
    done: () => void,
  ) {
    const run: Settle = { lead, kind, commit, dropped: false, paint };
    settle = run;
    setPhase("springing");
    const land = () => {
      if (run.dropped || disposed) return;
      settle = null;
      endSettle();
      setPhase("idle");
      done();
    };
    const curve = settleCurve(from, to, velocity);
    if (!curve || !lead) {
      paint(to, false);
      land();
      return;
    }
    paint(from);
    getComputedStyle(lead).getPropertyValue("transform");
    const time = `${curve.duration * motionScale()}ms`;
    const ease = readsLinearEasing() ? curve.easing : curve.fallback;
    for (const el of settling()) {
      el.style.setProperty("--swipe-settle-time", time);
      el.style.setProperty("--swipe-settle-ease", ease);
      el.setAttribute("data-settling", "");
    }
    paint(to, false);
    const slide =
      typeof lead.getAnimations === "function"
        ? lead
            .getAnimations()
            .find((a) => a instanceof CSSTransition && a.transitionProperty === "transform")
        : undefined;
    if (!slide) {
      land();
      return;
    }
    void slide.finished.then(land, () => {});
  }

  const inTravel = (dx: number, panel: EventPanel, width: number) =>
    clampOffset(dx, panel, width) === dx;

  function catchSettle(width: number): { x: number; commit: boolean } | null {
    const run = settle;
    if (!run || run.kind !== "swipe" || !run.lead) return null;
    const x = new DOMMatrix(getComputedStyle(run.lead).transform).m41;
    if (!inTravel(x, active(), width)) return null;
    run.dropped = true;
    settle = null;
    endSettle();
    run.paint(x);
    setPhase("caught");
    return { x, commit: run.commit };
  }

  function settleSwipe(commit: boolean, dx: number, velocity: number, width: number) {
    const target = gesture()?.target;
    const paint = painter(width);
    if (!target || !paint) return;
    const current = wrappers[active()];
    const incoming = wrappers[target];
    const to = commit ? -incomingSide(target) * width : 0;
    const travel = dx * -incomingSide(target);
    const over = travel < 0 ? travel : travel > width ? travel - width : 0;
    const speed = over === 0 ? velocity : velocity * bandSlope(over, width);
    spring("swipe", commit, dx, to, speed, current, paint, () => {
      for (const el of [current, incoming]) {
        if (!el) continue;
        el.style.transform = "";
        el.style.top = "";
        el.style.minHeight = "";
      }
      if (commit && !rail?.closest("[data-closing]")) {
        show(target, true);
      } else {
        setGesture(null);
        setQuiet((panels) => without(panels, target));
      }
      setBadgeProgress(restOf(active()), false);
    });
  }

  function beginDrag(state: Touch) {
    const target = otherPanel(active());
    const top = scroller?.scrollTop ?? 0;
    const tall = scroller && rail ? scroller.clientHeight - rail.offsetTop : 0;
    setShown((panels) => new Set(panels).add(target));
    setQuiet((panels) => new Set(panels).add(target));
    setGesture({ target });
    flush();
    window.getSelection()?.removeAllRanges();
    state.state = "dragging";
    setPhase("dragging");
    state.paint = painter(state.width) ?? undefined;
    const incoming = wrappers[target];
    if (!incoming) return;
    incoming.style.top = `${top}px`;
    incoming.style.minHeight = `${tall}px`;
  }

  function onPointerDown(e: PointerEvent) {
    if (e.pointerType !== "touch" || touch || entering() !== null || zoomed()) return;
    if (!(e.target instanceof Element) || !rail) return;
    const width = rail.clientWidth;
    if (settle) {
      const caught = catchSettle(width);
      if (caught === null) return;
      e.preventDefault();
      armSwallow();
      touch = {
        id: e.pointerId,
        x0: e.clientX - caught.x,
        y0: e.clientY,
        samples: [{ x: e.clientX, t: e.timeStamp }],
        state: "caught",
        dx: caught.x,
        width,
        catchX: e.clientX,
        catchY: e.clientY,
        commit: caught.commit,
      };
      return;
    }
    if (startsInside(e.target, rail, (el) => getComputedStyle(el))) return;
    touch = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      samples: [{ x: e.clientX, t: e.timeStamp }],
      state: "pending",
      dx: 0,
      width,
    };
  }

  function onPointerMove(e: PointerEvent) {
    const state = touch;
    if (!state || e.pointerId !== state.id || state.state === "refused") return;
    const dx = e.clientX - state.x0;
    const dy = e.clientY - state.y0;
    if (state.state === "caught") {
      const sx = e.clientX - (state.catchX ?? e.clientX);
      const sy = e.clientY - (state.catchY ?? e.clientY);
      if (state.held || !pastSlop(sx, sy)) return;
      if (Math.abs(sx) <= Math.abs(sy)) {
        state.held = true;
        return;
      }
      state.state = "dragging";
      setPhase("dragging");
      state.paint = painter(state.width) ?? undefined;
      state.samples = [{ x: e.clientX, t: e.timeStamp }];
      disarmSwallow();
    }
    if (state.state === "pending") {
      if (!pastSlop(dx, dy)) return;
      if (beginsBand({ dx, dy, panel: active() })) {
        window.getSelection()?.removeAllRanges();
        state.state = "banding";
        setPhase("banding");
      } else if (leavable() && beginsDrag({ dx, dy, panel: active() })) {
        beginDrag(state);
      } else {
        state.state = "refused";
        return;
      }
    }
    state.samples.push({ x: e.clientX, t: e.timeStamp });
    if (state.samples.length > 16) state.samples.shift();
    if (state.state === "banding") {
      state.dx = bandOffset(dx, active(), state.width);
      const panel = wrappers[active()];
      if (panel) panel.style.transform = `translateX(${state.dx}px)`;
      return;
    }
    state.dx = clampOffset(dx, active(), state.width);
    state.paint?.(state.dx);
  }

  function onPointerEnd(e: PointerEvent) {
    const state = touch;
    if (!state || e.pointerId !== state.id) return;
    touch = null;
    if (state.state === "caught") {
      if (e.type === "pointerup" && swallowArmed) awaitSwallowed(e.clientX, e.clientY);
      else disarmSwallow();
      resumeCaught(state);
      return;
    }
    if (state.state === "banding") {
      const panel = wrappers[active()];
      const raw = e.clientX - state.x0;
      const speed =
        state.dx === 0 ? 0 : velocityOf([...state.samples, { x: e.clientX, t: e.timeStamp }]);
      spring(
        "band",
        false,
        state.dx,
        0,
        speed * bandSlope(raw, state.width),
        panel,
        (x) => {
          if (panel) panel.style.transform = `translateX(${x}px)`;
        },
        () => {
          if (panel) panel.style.transform = "";
        },
      );
      return;
    }
    if (state.state !== "dragging") return;
    state.samples.push({ x: e.clientX, t: e.timeStamp });
    const velocity = velocityOf(state.samples);
    const commit =
      e.type === "pointerup" &&
      shouldCommit({ dx: state.dx, velocity, width: state.width, panel: active() });
    settleSwipe(commit, state.dx, e.type === "pointerup" ? velocity : 0, state.width);
  }

  function resumeCaught(state: Touch) {
    settleSwipe(state.commit === true, state.dx, 0, state.width);
  }

  function pressBadge(e: MouseEvent) {
    const byPointer = pressedByPointer(e);
    if (byPointer && (entering() !== null || gesture() !== null || moving())) return;
    show(otherPanel(active()), false, byPointer);
  }

  function holdRail(el: HTMLDivElement) {
    rail = el;
    el.addEventListener("click", swallowClick, true);
    // WARNING: bound here, not as onPointerDown props: Solid delegates those to document, where every pointer move on the page would run its dispatcher.
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerEnd);
    el.addEventListener("pointercancel", onPointerEnd);
  }

  function holdBadge(el: HTMLButtonElement) {
    badgeEl = el;
    setBadgeProgress(restOf(active()), false);
  }

  const badge = (
    <Show when={active() === "rsvp" || rsvpReachable()}>
      <Button
        ref={holdBadge}
        variant="chip"
        size="sm"
        class="min-h-11"
        disabled={busy()}
        onClick={pressBadge}
      >
        <span class="grid overflow-clip">
          <span
            class={BADGE_LABEL}
            aria-hidden={active() !== "details" ? "true" : undefined}
            style={{
              opacity: "calc(1 - var(--badge-progress))",
              transform: "translateX(calc(var(--badge-progress) * -100%))",
            }}
          >
            {rsvp.closed ? "View your RSVP" : "Give RSVP"}
            <span aria-hidden="true">→</span>
          </span>
          <span
            class={BADGE_LABEL}
            aria-hidden={active() !== "rsvp" ? "true" : undefined}
            style={{
              opacity: "var(--badge-progress)",
              transform: "translateX(calc((1 - var(--badge-progress)) * 100%))",
            }}
          >
            <span aria-hidden="true">←</span>
            See details
          </span>
        </span>
      </Button>
    </Show>
  );

  const sheetTitles = (
    <>
      <h2
        id={titleIds.details}
        ref={(el) => (titles.details = el)}
        tabindex="-1"
        hidden={active() !== "details"}
        class={TITLE}
      >
        <span class="sr-only">Details,</span> {props.event.name}
      </h2>
      <h2
        id={titleIds.rsvp}
        ref={(el) => (titles.rsvp = el)}
        tabindex="-1"
        hidden={active() !== "rsvp"}
        class={TITLE}
      >
        <span class="sr-only">{rsvp.closed ? "Your RSVP," : "Respond,"}</span> {props.event.name}
      </h2>
    </>
  );

  return (
    <AnimatedModal
      onClose={props.onClose}
      labelledBy={titleIds[active()]}
      themeVars={props.themeVars}
      flushBottom
      scrollRef={(el) => (scroller = el)}
      toolbar
      title={sheetTitles}
      action={badge}
    >
      <div
        ref={holdRail}
        class={[
          "-mx-6 flex grow flex-col px-6",
          {
            "touch-pan-y": !zoomed(),
            "touch-pinch-zoom": !zoomed(),
            "overflow-x-clip": entering() !== null || gesture() !== null || moving(),
            relative: gesture() !== null || moving(),
            "select-none": gesture() !== null || moving(),
          },
        ]}
      >
        <Show when={shown().has("details")}>
          <div
            ref={(el) => (wrappers.details = el)}
            data-panel="details"
            class={[
              "pb-[max(2.5rem,env(safe-area-inset-bottom))] md:pb-10",
              {
                "animate-panel-from-start": switched() && !quiet().has("details"),
                "pointer-events-none": entering() === "details",
                absolute: gesture()?.target === "details",
                "inset-x-6": gesture()?.target === "details",
                "will-change-transform": gesture() !== null || moving(),
              },
            ]}
            hidden={active() !== "details" && gesture()?.target !== "details"}
            inert={gesture()?.target === "details"}
          >
            <DetailsPanel
              event={props.event}
              siteUrl={props.siteUrl}
              members={rsvp.members}
              replied={props.replied}
              rsvpClosed={rsvp.closed}
              rsvpClosedOn={rsvp.closedOn}
            />
          </div>
        </Show>
        <Show when={shown().has("rsvp")}>
          <div
            ref={(el) => (wrappers.rsvp = el)}
            data-panel="rsvp"
            class={[
              "flex grow flex-col",
              {
                "animate-panel-from-end": switched() && !quiet().has("rsvp"),
                "pointer-events-none": entering() === "rsvp",
                absolute: gesture()?.target === "rsvp",
                "inset-x-6": gesture()?.target === "rsvp",
                "will-change-transform": gesture() !== null || moving(),
              },
            ]}
            hidden={active() !== "rsvp" && gesture()?.target !== "rsvp"}
            inert={gesture()?.target === "rsvp"}
          >
            <RsvpPanel
              {...rsvp}
              event={props.event}
              onClose={props.onClose}
              active={active() === "rsvp"}
              onBusyChange={setBusy}
            />
          </div>
        </Show>
      </div>
    </AnimatedModal>
  );
}
