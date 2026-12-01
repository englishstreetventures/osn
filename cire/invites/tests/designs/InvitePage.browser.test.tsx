import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, waitFor, within } from "@solidjs/testing-library";

import "../../src/styles/global.css";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { noteClaimed } from "../../src/components/claim-session";
import { SWEEP_DURATION_MS, TOTAL_DURATION_MS } from "../../src/components/rsvp-responded";
import { SAVED_DWELL_MS } from "../../src/components/rsvp-saved";
import type { ClaimResult } from "../../src/components/types";
import classicInvitePage from "../../src/designs/classic/InvitePage";
import galaInvitePage from "../../src/designs/gala/InvitePage";
import { Z_LAYER } from "../../src/lib/z-index";
import { noSession, withSession } from "../test-support/claim-fetch";

/**
 * The whole invite page, in a real browser, with a real RSVP save measured on
 * the Respond button afterwards.
 *
 * `InvitePage.test.tsx` mocks `EventSheet`, `motion`, `UnlockReveal.motion`,
 * `@shared/toast` and `PulseAccountLink` — necessarily, to assert the page's
 * wiring in isolation. That leaves nothing anywhere in the suite that exercises
 * the confirmation inside the page it actually ships in: the themed events
 * `<section>`, the `[data-event-card]` wrappers the unlock reveal moves with a
 * `transform`, and the modal overlay that unmounts on top of it all.
 *
 * Only `PulseAccountLink` is stubbed here — it reaches the account API and has
 * its own tests. Everything the confirmation and the toast touch is the real
 * thing.
 */

vi.mock("../../src/components/PulseAccountLink", () => ({
  PulseAccountLink: () => <div data-testid="pulse-account-link-stub" />,
}));

/** Two members on one event, so a partial save is possible. */
const claim: ClaimResult = {
  publicId: "SHARMA-JOY-RK97",
  familyName: "Sharma",
  members: [
    {
      guestId: "guest-priya",
      firstName: "Priya",
      lastName: "Sharma",
      nickname: null,
      eventIds: ["event-1"],
    },
    {
      guestId: "guest-raj",
      firstName: "Raj",
      lastName: "Sharma",
      nickname: null,
      eventIds: ["event-1"],
    },
  ],
  events: [
    {
      id: "event-1",
      name: "Mehndi",
      description: "Henna evening",
      startAt: "2026-09-18T16:00:00+10:00",
      endAt: "2026-09-18T22:00:00+10:00",
      timezone: "Australia/Sydney",
      address: "Sharma Residence",
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
      imageUrl: null,
    },
  ],
  rsvps: [],
};

const row = (guestId: string) => ({
  guestId,
  eventId: "event-1",
  status: "attending" as const,
  dietary: "",
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function respondButton(): HTMLButtonElement {
  const card = [...document.querySelectorAll("[data-event-card]")].find((el) =>
    el.textContent?.includes("Mehndi"),
  ) as HTMLElement;
  return [...card.querySelectorAll("button")].find(
    (b) => b.textContent === "Respond" || b.textContent === "RSVP given",
  ) as HTMLButtonElement;
}

function fill(): HTMLElement {
  return respondButton().querySelector("span[aria-hidden='true']") as HTMLElement;
}

function scaleX(el: HTMLElement): number {
  const raw = getComputedStyle(el).scale;
  if (raw === "none") return 1;
  return Number.parseFloat(raw.split(" ")[0]!);
}

function fieldsetFor(name: string): HTMLElement {
  for (const l of document.querySelectorAll("legend")) {
    if ((l.textContent ?? "").includes(name)) return l.closest("fieldset") as HTMLElement;
  }
  throw new Error(`fieldset for ${name} not found`);
}

function answer(name: string) {
  const buttons = [...fieldsetFor(name).querySelectorAll("button")];
  (buttons.find((b) => b.textContent === "Attending") as HTMLButtonElement).click();
}

/**
 * The sheet's Save button, scoped to the dialog. NOT `document.querySelector(
 * "button[type=submit]")` — the login form stays in the layout after the invite
 * opens (only `display: none`), and its "Open invitation" submit comes first in
 * the DOM, so an unscoped query silently clicks that instead and the RSVP is
 * never sent.
 */
function save() {
  (document.querySelector('dialog button[type="submit"]') as HTMLButtonElement).click();
}

/**
 * The toast element carrying a given message, plus the `position: fixed`
 * container `@shared/toast` mounts it in.
 */
function toastFor(message: string) {
  const el = [...document.querySelectorAll("div")].find((d) => d.textContent === message);
  if (!el) return null;
  let container: HTMLElement | null = el;
  while (container && getComputedStyle(container).position !== "fixed") {
    container = container.parentElement;
  }
  return { el, container };
}

/**
 * The colour an element is actually painted ON, compositing every translucent
 * background between it and the root on a 1x1 canvas.
 *
 * Composited rather than read off one node: the palette's own `--toast-border`
 * is an alpha colour, Tailwind's `/12`-style modifiers compute to `color-mix`
 * results Chrome serialises as `oklab(… / .12)`, and a ratio measured against
 * an uncomposited colour is a ratio for a colour nobody sees. The canvas parses
 * whatever `getComputedStyle` returns, which is the point — no colour parser
 * here has to keep up with CSS Color 4.
 */
function paintedBackdrop(element: Element): string {
  const layers: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") layers.push(bg);
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers.toReversed()) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * The ink an element is painted IN, composited over its own backdrop: its
 * `color`, or for an SVG shape its `fill`.
 */
function paintedInk(element: Element, property: "color" | "fill" = "color"): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = paintedBackdrop(element);
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = getComputedStyle(element)[property];
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * The pixels an SVG mark paints at points of its 24-unit viewBox, read from a
 * screenshot of it drawn 240px square, so each point sits well inside a stroke
 * rather than on an antialiased edge. Its one-line slot is let grow with it,
 * so the toast's own surface still lies behind every point.
 */
async function markPixels(
  mark: SVGSVGElement,
  points: readonly (readonly [number, number])[],
): Promise<string[]> {
  mark.setAttribute("width", "240");
  mark.setAttribute("height", "240");
  (mark.parentElement as HTMLElement).style.height = "auto";
  const base64 = await page.screenshot({ element: mark, save: false });
  // Decoded by hand, not through `fetch`: this suite stubs `fetch` for the API.
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  const scale = bitmap.width / 24;
  return points.map(([x, y]) => {
    const [r, g, b] = ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  });
}

/** The largest gap between two `rgb(…)` strings in any one channel. */
function channelGap(a: string, b: string): number {
  const channels = (c: string) => c.match(/\d+/g)!.map(Number);
  const [x, y] = [channels(a), channels(b)];
  return Math.max(...x.map((v, i) => Math.abs(v - y[i])));
}

/**
 * The nearest ancestor that would become the containing block for a
 * `position: fixed` descendant — a `transform`, `filter`, `perspective`,
 * `contain` or `will-change` on any ancestor does it, and it makes that
 * ancestor a stacking context too. This is the exact mechanism that broke the
 * toast: `<Toaster>` used to live inside the events section, which the unlock
 * reveal moves with a `transform`, so the toast was positioned against the
 * section and stacked inside it — below the page-level `z-100` modal, whatever
 * `z-index` the toast itself carried.
 *
 * Not asserted with `elementFromPoint`: the toast container is deliberately
 * `pointer-events: none`, so hit-testing sees straight through it to whatever
 * is behind and would report a "covered" toast that is painted perfectly well.
 */
function fixedContainingBlockAncestor(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (
      cs.transform !== "none" ||
      cs.filter !== "none" ||
      cs.perspective !== "none" ||
      cs.willChange.includes("transform") ||
      cs.contain.includes("paint") ||
      cs.contain.includes("layout")
    ) {
      return p;
    }
  }
  return null;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

/**
 * Wait out the slide a switch between the sheet's panels plays. The sheet
 * ignores a tap on its badge until the slide ends (the double-tap guard), and
 * the badge does not move meanwhile, so Playwright's click, which waits only
 * for its target to stop moving, would land inside the slide.
 */
async function panelSettled(sheet: HTMLElement) {
  await new Promise(requestAnimationFrame);
  const slides = [...sheet.querySelectorAll<HTMLElement>("[data-panel]")].flatMap((panel) =>
    panel.getAnimations(),
  );
  await Promise.allSettled(slides.map((slide) => slide.finished));
}

/**
 * `vi.waitFor` options for the settled confirmation. The default 1000ms is too
 * short on purpose-built grounds: the sweep does not START until the sheet's
 * dwell has elapsed and then runs for `SWEEP_DURATION_MS` (500ms). The dwell is
 * a budget measured from the click (`savedDwellMs`), so `SAVED_DWELL_MS` is its
 * ceiling and this timeout stays an upper bound however fast the stubbed reply
 * lands. The generous ceiling costs nothing when the assertion passes —
 * `waitFor` returns as soon as it does — and the state it waits for is
 * permanent, so it can never overshoot.
 */
const SETTLED = { timeout: SAVED_DWELL_MS + SWEEP_DURATION_MS + 3000, interval: 50 };

/**
 * `waitFor` options for a sheet opening. Both packs import the sheet lazily, so
 * the first open in a run waits for its chunk to load: 0.8–1.1s in a cloud
 * session's Chromium, against `waitFor`'s 1000ms default.
 */
const SHEET_OPENS = { timeout: 3000 };
/**
 * A returning guest: the session restores, so the invite opens with no unlock
 * choreography to wait through. Two preconditions `createSessionRestore`
 * enforces and it is easy to miss — the `cire_claimed` cookie hint
 * (`noteClaimed()`), and a `slug`, without which it skips the request entirely.
 */
function openRestored(Pack: typeof classicInvitePage, rsvpResponses: Response[]) {
  noteClaimed();
  let call = 0;
  const inner = ((input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    // The invite retry, should one run. An empty body keeps the props' theme.
    if (url.includes("/api/invite/")) return Promise.resolve(json({}));
    if (url.includes("/api/rsvp")) {
      return Promise.resolve(rsvpResponses[call++] ?? json({ rsvps: [] }));
    }
    return Promise.resolve(json({}, 404));
  }) as typeof fetch;
  vi.stubGlobal("fetch", withSession(claim, inner));
  return render(() => <Pack apiUrl="https://api.test" slug="cire-wedding" />);
}

/**
 * A FIRST-time guest, typing their code. Unlike {@link openRestored} this runs
 * the real `unlockRevealSequence`, which is the difference that matters: it
 * moves the events `<section>` and every `[data-event-card]` with a
 * `transform`. A transformed ancestor becomes the containing block for
 * `position: fixed` descendants and creates a stacking context — so anything
 * fixed that lives inside that section (the `<Toaster>` does) stops being
 * positioned against the viewport.
 */
async function openByCode(Pack: typeof classicInvitePage, rsvpResponses: Response[]) {
  const view = submitCode(Pack, rsvpResponses);
  // The reveal choreography is ~1.2s of staggered animation before the cards
  // are settled and clickable.
  await waitFor(() => expect(respondButton()).toBeTruthy(), { timeout: 5000 });
  await wait(1500);
  return view;
}

/** A first-time guest submits their code; returns as the claim is sent. */
function submitCode(Pack: typeof classicInvitePage, rsvpResponses: Response[]) {
  let call = 0;
  const inner = ((input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    if (url.includes("/api/invite/")) return Promise.resolve(json({}));
    if (url.includes("/api/rsvp")) {
      return Promise.resolve(rsvpResponses[call++] ?? json({ rsvps: [] }));
    }
    if (url.includes("/api/claim")) return Promise.resolve(json(claim));
    return Promise.resolve(json({}, 404));
  }) as typeof fetch;
  // No `cire_claimed` hint and no session: the code form is the way in.
  vi.stubGlobal("fetch", noSession(inner));
  const view = render(() => <Pack apiUrl="https://api.test" slug="cire-wedding" />);

  const input = view.getByPlaceholderText(/PATEL-JOY/) as HTMLInputElement;
  fireEvent.input(input, { target: { value: "SHARMA-JOY-RK97" } });
  (
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Open invitation",
    ) as HTMLButtonElement
  ).click();
  return view;
}

/**
 * Run every case against BOTH design packs.
 *
 * The confirmation itself lives in `EventCard` and is pack-independent, so
 * duplicating these into a second file would be waste. What is NOT
 * pack-independent is the tree the toast assertions walk: gala nests its cards
 * two wrappers deeper than classic and its reveal (`gala/UnlockReveal.motion.ts`)
 * moves them on its own timing. Since the containing-block trap is invisible
 * to happy-dom by construction, a gala-only
 * wrapper that ever gains a `filter` or `will-change: transform` would put the
 * toast back behind the sheet with the fast tier still green — on the pack with
 * no measurement. `describe.each` buys the pack-specific half without
 * duplicating the pack-independent half.
 */
describe.each([
  ["classic", classicInvitePage],
  ["gala", galaInvitePage],
])("InvitePage (%s) — the RSVP confirmation in the page it ships in", (_name, Pack) => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    // The toast queue is a module singleton, so a toast one case raised is
    // still queued when the next page mounts: its container would open before
    // that page's sheet does, and the sheet's backdrop would then sit over it.
    // An app's page starts with an empty queue; so does each case here.
    resetToasts();
  });

  it("keeps the Respond fill painted after a complete save", async () => {
    openRestored(Pack, [json({ rsvps: [row("guest-priya"), row("guest-raj")] })]);
    await waitFor(() => expect(respondButton()).toBeTruthy(), { timeout: 3000 });

    expect(scaleX(fill())).toBe(0);

    respondButton().click();
    await waitFor(() => expect(document.querySelector("dialog")).toBeTruthy(), SHEET_OPENS);
    answer("Priya");
    answer("Raj");
    save();

    // `waitFor`, not a fixed sleep: the end state is permanent, so waiting
    // LONGER can never overshoot it, while a sleep sized to
    // `SAVED_DWELL_MS + SWEEP_DURATION_MS` has only its slack to absorb one long
    // task and otherwise reads the sweep mid-travel.
    await vi.waitFor(() => {
      expect(document.querySelector("dialog")).toBeNull();
      expect(scaleX(fill())).toBe(1);
    }, SETTLED);

    // The complaint, stated as an assertion: still filled seconds later.
    // +2000 is well past `TOTAL_DURATION_MS`; these are real sleeps, so the
    // margin is sized to the assertion rather than to rhetoric.
    await wait(TOTAL_DURATION_MS + 2000);
    expect(scaleX(fill())).toBe(1);
    expect(respondButton().querySelector("svg")).not.toBeNull();
  });

  it("moves between the details and the form in one sheet, and closes back onto Event details", async () => {
    // The pack's own wiring of the sheet, in the page it ships in: the card's
    // Event details opens the sheet on the details, the guest crosses to the
    // form and back without the dialog closing, and Escape hands focus back to
    // the button that opened it.
    openRestored(Pack, []);
    await waitFor(() => expect(respondButton()).toBeTruthy(), { timeout: 3000 });
    const card = respondButton().closest("article") as HTMLElement;
    const opener = [...card.querySelectorAll("button")].find(
      (b) => b.textContent === "Event details",
    ) as HTMLButtonElement;

    await userEvent.click(opener);
    await waitFor(() => expect(document.querySelector("dialog")).toBeTruthy(), SHEET_OPENS);
    const sheet = document.querySelector("dialog") as HTMLDialogElement;

    // The sheet's badge, by the name it has on the panel on screen: one
    // button whose words change with the panel.
    const badge = (name: "Give RSVP" | "See details") =>
      within(sheet).getByRole("button", { name });
    await userEvent.click(badge("Give RSVP"));
    expect(document.activeElement?.textContent).toMatch(/Respond.*Mehndi/);
    answer("Priya");
    await panelSettled(sheet);

    await userEvent.click(badge("See details"));
    expect(document.activeElement?.textContent).toMatch(/Details.*Mehndi/);
    expect(document.querySelector("dialog")).toBe(sheet);
    expect(sheet.matches(":modal")).toBe(true);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  /**
   * The whole reason the toast reads its colours from `--toast-*` rather than
   * re-using the page's `--color-error` / `--color-success`.
   *
   * Those two are walked against `--color-surface`; a toast paints on
   * `--color-surface-raised`, derived as `card ± 0.05` lightness and outside
   * that walk. On the built-in `jewel` preset the page's success green measures
   * 4.29:1 on the raised surface — under the 4.5 text minimum. `derivePalette`
   * emits a toast pair walked against the surface the toast is really on, and
   * this measures the composited result rather than trusting the token.
   *
   * Only a real browser can answer this: jsdom parses no stylesheet, so every
   * `getComputedStyle` here would return the empty string.
   */
  it("paints the toast legibly on the surface it actually sits on", async () => {
    openRestored(Pack, [json({ rsvps: [row("guest-priya")] })]);
    await waitFor(() => expect(respondButton()).toBeTruthy(), { timeout: 3000 });

    respondButton().click();
    await waitFor(() => expect(document.querySelector("dialog")).toBeTruthy(), SHEET_OPENS);
    answer("Priya");
    save();

    const { el } = await vi.waitFor(() => {
      const found = toastFor("Your RSVP for Mehndi has been recorded.");
      expect(found, "no toast element in the DOM at all").toBeTruthy();
      expect(found!.el.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
      return found!;
    }, SETTLED);

    const toast = el.closest(".ui-toast") as HTMLElement;
    expect(toast, "the message is not inside a toast element").toBeTruthy();

    // The message itself, on whatever the toast composites to.
    expect(
      contrastRatio(paintedInk(el), paintedBackdrop(el)),
      "the toast message is illegible on its own surface",
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);

    // And the tone mark, which is the half that carries the organiser's
    // semantic colour and the half the page tokens got wrong: a disc in that
    // colour with the tone's mark cut out of it. The disc, as painted, on the
    // surface it sits on.
    const mark = toast.querySelector<SVGSVGElement>(".ui-toast__glyph svg")!;
    const disc = mark.querySelector(".ui-toast__mark-ground")!;
    expect(
      contrastRatio(paintedInk(disc, "fill"), paintedBackdrop(mark)),
      "the tone mark is illegible on the toast surface",
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);

    // And the cut-out against the disc, read from the pixels, since a hole has
    // no colour of its own to read: once the toast has settled, the check's
    // corner (10.5, 15.5) and a point of disc clear of the check (12, 4.5).
    // The cut-out must show the toast's own surface, never a fallback white.
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => {})),
    );
    const [cut, painted] = await markPixels(mark, [
      [10.5, 15.5],
      [12, 4.5],
    ]);
    expect(
      channelGap(cut, paintedBackdrop(mark)),
      `the cut-out (${cut}) is not the toast surface (${paintedBackdrop(mark)})`,
    ).toBeLessThanOrEqual(3);
    expect(
      contrastRatio(cut, painted),
      "the cut-out is illegible on the tone mark",
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
  });

  it("shows the save toast where a guest can actually see it", async () => {
    openRestored(Pack, [json({ rsvps: [row("guest-priya")] })]);
    await waitFor(() => expect(respondButton()).toBeTruthy(), { timeout: 3000 });

    respondButton().click();
    await waitFor(() => expect(document.querySelector("dialog")).toBeTruthy(), SHEET_OPENS);
    answer("Priya");
    save();

    // A ceiling, so anchor it to the state that opens the window rather than to
    // the clock: the toast fires the moment the save lands, and the sheet's
    // label flipping to "Saved" is that same moment. `waitFor` on the toast's
    // geometry then absorbs the toast's enter animation without assuming a
    // duration for it.
    await vi.waitFor(() => {
      const submit = document.querySelector('dialog button[type="submit"]');
      // Null once the dwell has already closed the sheet — which also means the
      // save landed, so it satisfies this wait exactly as well as the label
      // does. Reading `.textContent` off null instead throws inside the
      // predicate, and a predicate that can never again succeed retries to the
      // deadline and fails hard rather than degrading. The window that
      // has to contain the first poll shrank with the dwell, and this
      // assertion is a clock ANCHOR for the toast checks below, not a claim
      // about how long the sheet stays up.
      expect(submit === null || submit.textContent!.includes("Saved")).toBe(true);
    });
    const { el, container } = await vi.waitFor(() => {
      const found = toastFor("Your RSVP for Mehndi has been recorded.");
      expect(found, "no toast element in the DOM at all").toBeTruthy();
      // Settled into the viewport, not still animating in from above it.
      expect(found!.el.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
      return found!;
    });

    // The mechanism, first: nothing between the toast and <body> may establish a
    // containing block, or it is positioned against that ancestor and stacked
    // inside it — below the sheet, whatever z-index it carries.
    expect(
      fixedContainingBlockAncestor(container!),
      "the toast is trapped inside a transformed ancestor's stacking context",
    ).toBeNull();
    // Two-sided on purpose. A lower bound alone is satisfied by any "just make
    // it big" z-index — the previous library hardcoded 9999 — so a one-sided
    // assertion passes while the toast sits ABOVE the consent banner, the one
    // thing that must never be buried. Above the SHEET is no longer this
    // number's business at all: the sheet is a `showModal()` dialog in the top
    // layer, which no z-index reaches, and the container's `topLayer` is what
    // puts the toast over it.
    const painted = Number.parseInt(getComputedStyle(container!).zIndex, 10);
    expect(painted, "the toast stacks below the page's own furniture").toBeGreaterThan(
      Z_LAYER.HERO_CUE,
    );
    expect(painted, "the toast stacks above the consent layers").toBeLessThan(Z_LAYER.CONSENT);
    // The top inset clears the status bar and Dynamic Island on a notched phone (issue #1700).
    expect(container!.style.top, "the toast sits below the status bar").toBe(
      "env(safe-area-inset-top)",
    );
    expect(container!.matches(":popover-open"), "the toast never entered the top layer").toBe(true);

    // Painted, on screen, and anchored where `top-center` says.
    const rect = el.getBoundingClientRect();
    expect(rect.width, "toast has no box").toBeGreaterThan(0);
    expect(rect.top, "toast is off the top of the viewport").toBeGreaterThanOrEqual(0);
    expect(rect.bottom, "toast is below the fold").toBeLessThanOrEqual(window.innerHeight);
    expect(rect.top, "toast is not anchored to the viewport top").toBeLessThan(200);
  });

  it("keeps the fill painted on the first-visit path, after the reveal has run", async () => {
    await openByCode(Pack, [json({ rsvps: [row("guest-priya"), row("guest-raj")] })]);

    respondButton().click();
    await waitFor(() => expect(document.querySelector("dialog")).toBeTruthy(), SHEET_OPENS);
    answer("Priya");
    answer("Raj");
    save();

    await vi.waitFor(() => expect(scaleX(fill())).toBe(1), SETTLED);
    await wait(TOTAL_DURATION_MS + 2000);
    expect(scaleX(fill())).toBe(1);
  });

  it("shows the save toast on the first-visit path too", async () => {
    // The path the restored test cannot cover: `unlockRevealSequence` has run,
    // so the events section has been moved by a transform, and anything fixed
    // inside a transformed section is no longer positioned against the
    // viewport.
    await openByCode(Pack, [json({ rsvps: [row("guest-priya")] })]);

    respondButton().click();
    await waitFor(() => expect(document.querySelector("dialog")).toBeTruthy(), SHEET_OPENS);
    answer("Priya");
    save();
    await vi.waitFor(() => {
      const submit = document.querySelector('dialog button[type="submit"]');
      // Null once the dwell has already closed the sheet — which also means the
      // save landed, so it satisfies this wait exactly as well as the label
      // does. Reading `.textContent` off null instead throws inside the
      // predicate, and a predicate that can never again succeed retries to the
      // deadline and fails hard rather than degrading. The window that
      // has to contain the first poll shrank with the dwell, and this
      // assertion is a clock ANCHOR for the toast checks below, not a claim
      // about how long the sheet stays up.
      expect(submit === null || submit.textContent!.includes("Saved")).toBe(true);
    });

    const { el, container } = await vi.waitFor(() => {
      const found = toastFor("Your RSVP for Mehndi has been recorded.");
      expect(found, "no toast element in the DOM at all").toBeTruthy();
      // Settled into the viewport, not still animating in from above it.
      expect(found!.el.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
      return found!;
    });

    // The mechanism, first: nothing between the toast and <body> may establish a
    // containing block, or it is positioned against that ancestor and stacked
    // inside it — below the sheet, whatever z-index it carries.
    expect(
      fixedContainingBlockAncestor(container!),
      "the toast is trapped inside a transformed ancestor's stacking context",
    ).toBeNull();
    // Two-sided on purpose. A lower bound alone is satisfied by any "just make
    // it big" z-index — the previous library hardcoded 9999 — so a one-sided
    // assertion passes while the toast sits ABOVE the consent banner, the one
    // thing that must never be buried. Above the SHEET is no longer this
    // number's business at all: the sheet is a `showModal()` dialog in the top
    // layer, which no z-index reaches, and the container's `topLayer` is what
    // puts the toast over it.
    const painted = Number.parseInt(getComputedStyle(container!).zIndex, 10);
    expect(painted, "the toast stacks below the page's own furniture").toBeGreaterThan(
      Z_LAYER.HERO_CUE,
    );
    expect(painted, "the toast stacks above the consent layers").toBeLessThan(Z_LAYER.CONSENT);
    // The top inset clears the status bar and Dynamic Island on a notched phone (issue #1700).
    expect(container!.style.top, "the toast sits below the status bar").toBe(
      "env(safe-area-inset-top)",
    );
    expect(container!.matches(":popover-open"), "the toast never entered the top layer").toBe(true);

    // Painted, on screen, and anchored where `top-center` says.
    const rect = el.getBoundingClientRect();
    expect(rect.width, "toast has no box").toBeGreaterThan(0);
    expect(rect.top, "toast is off the top of the viewport").toBeGreaterThanOrEqual(0);
    expect(rect.bottom, "toast is below the fold").toBeLessThanOrEqual(window.innerHeight);
    expect(rect.top, "toast is not anchored to the viewport top").toBeLessThan(200);
  });
  it("rises the welcome and shimmers its heading through the page's own swap", async () => {
    // `UnlockReveal.browser.test.ts` stands in for the page with its own
    // `onFormHidden`. Here the swap is the page's: `setRevealed` flips
    // LoginSection's `display` binding, and the sequence starts the welcome's
    // step straight after. A CSS animation never starts on a `display: none`
    // element, so a swap that landed later (deferred to a microtask, an
    // effect or a transition) would leave the welcome and its heading to pop
    // in with no motion while every other test stayed green.
    submitCode(Pack, []);
    const seen = new Set<string>();
    let eventsStarted = false;
    const deadline = performance.now() + 5000;
    while (!eventsStarted && performance.now() < deadline) {
      await nextFrame();
      const frame: string[] = [];
      for (const animation of document.getAnimations()) {
        if (!(animation instanceof CSSAnimation)) continue;
        const target = (animation.effect as KeyframeEffect | null)?.target;
        if (!(target instanceof HTMLElement) || !target.dataset.unlock) continue;
        if (target.dataset.unlock === "section") eventsStarted = true;
        frame.push(`${target.dataset.unlock} ${target.tagName} ${animation.animationName}`);
      }
      // Only frames before the events' step count.
      if (!eventsStarted) for (const entry of frame) seen.add(entry);
    }
    expect(eventsStarted, "the events' step never started").toBe(true);
    expect([...seen]).toEqual(
      expect.arrayContaining(["welcome DIV unlock-rise", "shimmer H2 unlock-shimmer"]),
    );
    // The reveal ends with every mark off.
    await waitFor(() => expect(document.querySelector("[data-unlock]")).toBeNull(), {
      timeout: 5000,
    });
  });

  it("the code form comes back PAINTED after sign-out", async () => {
    // The unit tier mocks `UnlockReveal.motion` and `motion` away, so it asserts
    // the form is back in the layout and never that it is visible. The real
    // sequence closes the form at once and writes no style on it. Solid's
    // binding there owns only `display`, so anything the reveal ever left
    // inline (an `opacity: 0`) would bring the form back fully transparent — a
    // blank panel, and the guest's only way out is a reload, which (the session
    // cookie being untouched) re-opens the invite they were trying to leave.
    await openByCode(Pack, []);

    const button = [...document.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("Sign out"),
    ) as HTMLButtonElement;
    expect(button, "the sign-out control is not rendered").toBeTruthy();
    // The copy names the household it ends, so it cannot read as a generic
    // "start over" — this fixture has two members, so it is the family name.
    expect(button.textContent).toBe("Not Sharma? Sign out");
    button.click();

    const input = document.querySelector("input[aria-label='Invitation code']") as HTMLInputElement;
    await waitFor(() => expect(input.checkVisibility()).toBe(true), { timeout: 3000 });

    // `checkVisibility` with both flags is the honest question: `display` alone
    // was never the failure — opacity was.
    expect(
      input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
      "the restored code form is in the layout but not painted",
    ).toBe(true);

    // And the wrapper itself is at full opacity, not merely the field inside it.
    const wrapper = input.closest("form")?.parentElement as HTMLElement;
    expect(Number.parseFloat(getComputedStyle(wrapper).opacity)).toBe(1);

    // Usable, not just visible — measured in a real browser rather than jsdom.
    expect(input.disabled).toBe(false);
    const rect = input.getBoundingClientRect();
    expect(rect.width, "the code field has no box").toBeGreaterThan(0);

    // Focus lands on the field. A real browser drops `focus()` on an element
    // that is still `display: none`, so this holds only if the page swapped
    // the form back before the panel moved focus — the order jsdom cannot see.
    expect(document.activeElement, "focus did not follow the swap back to the form").toBe(input);
  });
});

describe("gala InvitePage — the claim panel on a wide screen", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("sits flush with the events column's left edge from md up", async () => {
    // Gala's panel layout is an inset card: centred on a phone, and from `md`
    // on aligned with the column of events below it rather than floating in
    // the middle of the page.
    await page.viewport(1024, 900);
    await openByCode(galaInvitePage, []);

    const input = document.querySelector("input[aria-label='Invitation code']") as HTMLElement;
    const card = [...document.querySelectorAll<HTMLElement>("[style]")].find(
      (el) =>
        el.style.getPropertyValue("background-color") === "var(--invite-section-bg)" &&
        el.contains(input),
    )!;
    expect(card, "the claim card is not rendered").toBeTruthy();
    const events = document.querySelector("[data-testid='events-column']") as HTMLElement;

    const cardBox = card.getBoundingClientRect();
    const eventsBox = events.getBoundingClientRect();
    expect(cardBox.width, "the claim card has no box").toBeGreaterThan(0);
    // Narrower than the page, so "flush left" is not just "full width".
    expect(cardBox.width).toBeLessThan(eventsBox.width);
    expect(Math.abs(cardBox.left - eventsBox.left)).toBeLessThanOrEqual(1);
  });
});

describe.each([
  ["classic", classicInvitePage, () => import("../../src/designs/classic/FaqSection")],
  ["gala", galaInvitePage, () => import("../../src/designs/gala/FaqSection")],
] as const)("%s InvitePage — the FAQ in a real browser", (_name, Pack, loadFaqSection) => {
  // Each pack loads its FAQ section through a `lazy()` import of its own, cold
  // until a claim carries a FAQ, and a lazy chunk's first load can take most of
  // `waitFor`'s one-second default (see `SHEET_OPENS`). Loaded here, the tests'
  // waits cover only the section rendering.
  beforeAll(async () => {
    await loadFaqSection();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const faq = {
    visible: true,
    entries: [
      {
        id: "faq_a",
        question: "Is there parking?",
        answer: "Yes — sixty spaces.\nOverflow next door.",
      },
      { id: "faq_b", question: "Are children invited?", answer: "To the ceremony." },
    ],
  };

  function openWithFaq() {
    noteClaimed();
    const inner = ((input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/api/invite/")) return Promise.resolve(json({}));
      return Promise.resolve(json({}, 404));
    }) as typeof fetch;
    vi.stubGlobal("fetch", withSession({ ...claim, faq }, inner));
    return render(() => <Pack apiUrl="https://api.test" slug="cire-wedding" />);
  }

  it("opens an answer from its question, and only that one", async () => {
    await page.viewport(390, 844);
    openWithFaq();
    const section = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-invite-faq]");
      expect(el, "the FAQ section did not render").toBeTruthy();
      return el!;
    });
    const [first, second] = [...section.querySelectorAll("details")];
    const firstAnswer = first!.querySelector("p")!;

    // Closed: the answer is not rendered. (Chromium keeps a closed disclosure's
    // content laid out but skips painting it, so its box is no guide.)
    expect(first!.open).toBe(false);
    expect(firstAnswer.checkVisibility()).toBe(false);

    first!.querySelector("summary")!.click();
    expect(first!.open).toBe(true);
    expect(second!.open).toBe(false);
    expect(firstAnswer.checkVisibility()).toBe(true);
    expect(second!.querySelector("p")!.checkVisibility()).toBe(false);
    // Open: two lines, since the organiser's line break is kept.
    const lineHeight = Number.parseFloat(getComputedStyle(firstAnswer).lineHeight);
    expect(firstAnswer.getBoundingClientRect().height).toBeGreaterThanOrEqual(lineHeight * 2 - 1);

    // The "+" turns into a "×" as its disclosure opens (Tailwind's `rotate-*`
    // sets the `rotate` property, not `transform`); the closed one stays a "+".
    const mark = (d: HTMLDetailsElement) => d.querySelector("summary [aria-hidden='true']")!;
    await waitFor(() => expect(getComputedStyle(mark(first!)).rotate).toBe("45deg"));
    expect(getComputedStyle(mark(second!)).rotate).toBe("none");

    // The question itself is the 44px touch target.
    expect(first!.querySelector("summary")!.getBoundingClientRect().height).toBeGreaterThanOrEqual(
      44,
    );
  });

  it("lines its heading up with the events heading above it", async () => {
    await page.viewport(1280, 900);
    openWithFaq();
    const faqHeading = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-invite-faq] h2");
      expect(el).toBeTruthy();
      return el!;
    });
    const eventsHeading = [...document.querySelectorAll<HTMLElement>("h2")].find(
      (h) => h.textContent === "Your Events",
    )!;
    const a = faqHeading.getBoundingClientRect();
    const b = eventsHeading.getBoundingClientRect();
    expect(a.width).toBeGreaterThan(0);
    expect(Math.abs(a.left - b.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
  });

  it("opens and closes a question from the keyboard", async () => {
    openWithFaq();
    const summary = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-invite-faq] summary");
      expect(el).toBeTruthy();
      return el!;
    });
    // A summary is focusable with no tabindex of its own.
    summary.focus();
    expect(document.activeElement).toBe(summary);
    await userEvent.keyboard("{Enter}");
    expect((summary.parentElement as HTMLDetailsElement).open).toBe(true);
    await userEvent.keyboard(" ");
    expect((summary.parentElement as HTMLDetailsElement).open).toBe(false);
  });
});
