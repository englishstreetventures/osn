import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { resetToasts } from "@shared/toast";
import { cleanup, fireEvent, render, waitFor, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { noteClaimed } from "../../src/components/claim-session";
import { SWEEP_DURATION_MS, TOTAL_DURATION_MS } from "../../src/components/rsvp-responded";
import { SAVED_DWELL_MS } from "../../src/components/rsvp-saved";
import type { ClaimResult } from "../../src/components/types";
import atelierInvitePage from "../../src/frames/atelier/InvitePage";
import classicInvitePage from "../../src/frames/classic/InvitePage";
import galaInvitePage from "../../src/frames/gala/InvitePage";
import { Z_LAYER } from "../../src/lib/z-index";
import { noSession, withSession } from "../test-support/claim-fetch";
import { wearFrame } from "../test-support/frame-sheet";

vi.mock("../../src/components/PulseAccountLink", () => ({
  PulseAccountLink: () => <div data-testid="pulse-account-link-stub" />,
}));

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
  flush();
}

function save() {
  (document.querySelector('dialog button[type="submit"]') as HTMLButtonElement).click();
  flush();
}

function toastFor(message: string) {
  const el = [...document.querySelectorAll("div")].find((d) => d.textContent === message);
  if (!el) return null;
  let container: HTMLElement | null = el;
  while (container && getComputedStyle(container).position !== "fixed") {
    container = container.parentElement;
  }
  return { el, container };
}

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

async function markPixels(
  mark: SVGSVGElement,
  points: readonly (readonly [number, number])[],
): Promise<string[]> {
  mark.setAttribute("width", "240");
  mark.setAttribute("height", "240");
  (mark.parentElement as HTMLElement).style.height = "auto";
  const base64 = await page.screenshot({ element: mark, save: false });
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

function channelGap(a: string, b: string): number {
  const channels = (c: string) => c.match(/\d+/g)!.map(Number);
  const [x, y] = [channels(a), channels(b)];
  return Math.max(...x.map((v, i) => Math.abs(v - y[i])));
}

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

async function panelSettled(sheet: HTMLElement) {
  await new Promise(requestAnimationFrame);
  const slides = [...sheet.querySelectorAll<HTMLElement>("[data-panel]")].flatMap((panel) =>
    panel.getAnimations(),
  );
  await Promise.allSettled(slides.map((slide) => slide.finished));
}

const SETTLED = { timeout: SAVED_DWELL_MS + SWEEP_DURATION_MS + 3000, interval: 50 };

const SHEET_OPENS = { timeout: 3000 };
function openRestored(Pack: typeof classicInvitePage, rsvpResponses: Response[]) {
  noteClaimed();
  let call = 0;
  const inner = ((input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    if (url.includes("/api/invite/")) return Promise.resolve(json({}));
    if (url.includes("/api/rsvp")) {
      return Promise.resolve(rsvpResponses[call++] ?? json({ rsvps: [] }));
    }
    return Promise.resolve(json({}, 404));
  }) as typeof fetch;
  vi.stubGlobal("fetch", withSession(claim, inner));
  return render(() => <Pack apiUrl="https://api.test" slug="cire-wedding" />);
}

async function openByCode(Pack: typeof classicInvitePage, rsvpResponses: Response[]) {
  const view = submitCode(Pack, rsvpResponses);
  await waitFor(() => expect(respondButton()).toBeTruthy(), { timeout: 5000 });
  await wait(1500);
  return view;
}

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

describe.each([
  ["classic", classicInvitePage],
  ["gala", galaInvitePage],
  ["atelier", atelierInvitePage],
] as const)("InvitePage (%s) — the RSVP confirmation in the page it ships in", (frameId, Pack) => {
  beforeAll(() => wearFrame(frameId));

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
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

    await vi.waitFor(() => {
      expect(document.querySelector("dialog")).toBeNull();
      expect(scaleX(fill())).toBe(1);
    }, SETTLED);

    await wait(TOTAL_DURATION_MS + 2000);
    expect(scaleX(fill())).toBe(1);
    expect(respondButton().querySelector("svg")).not.toBeNull();
  });

  it("moves between the details and the form in one sheet, and closes back onto Event details", async () => {
    openRestored(Pack, []);
    await waitFor(() => expect(respondButton()).toBeTruthy(), { timeout: 3000 });
    const card = respondButton().closest("article") as HTMLElement;
    const opener = [...card.querySelectorAll("button")].find(
      (b) => b.textContent === "Event details",
    ) as HTMLButtonElement;

    await userEvent.click(opener);
    await waitFor(() => expect(document.querySelector("dialog")).toBeTruthy(), SHEET_OPENS);
    const sheet = document.querySelector("dialog") as HTMLDialogElement;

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

    expect(
      contrastRatio(paintedInk(el), paintedBackdrop(el)),
      "the toast message is illegible on its own surface",
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);

    const mark = toast.querySelector<SVGSVGElement>(".ui-toast__glyph svg")!;
    const disc = mark.querySelector(".ui-toast__mark-ground")!;
    expect(
      contrastRatio(paintedInk(disc, "fill"), paintedBackdrop(mark)),
      "the tone mark is illegible on the toast surface",
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);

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

    await vi.waitFor(() => {
      const submit = document.querySelector('dialog button[type="submit"]');
      expect(submit === null || submit.textContent!.includes("Saved")).toBe(true);
    });
    const { el, container } = await vi.waitFor(() => {
      const found = toastFor("Your RSVP for Mehndi has been recorded.");
      expect(found, "no toast element in the DOM at all").toBeTruthy();
      expect(found!.el.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
      return found!;
    });

    expect(
      fixedContainingBlockAncestor(container!),
      "the toast is trapped inside a transformed ancestor's stacking context",
    ).toBeNull();
    const painted = Number.parseInt(getComputedStyle(container!).zIndex, 10);
    expect(painted, "the toast stacks below the page's own furniture").toBeGreaterThan(
      Z_LAYER.HERO_CUE,
    );
    expect(painted, "the toast stacks above the consent layers").toBeLessThan(Z_LAYER.CONSENT);
    expect(container!.style.top, "the toast sits below the status bar").toBe(
      "env(safe-area-inset-top)",
    );
    expect(container!.matches(":popover-open"), "the toast never entered the top layer").toBe(true);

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
    await openByCode(Pack, [json({ rsvps: [row("guest-priya")] })]);

    respondButton().click();
    await waitFor(() => expect(document.querySelector("dialog")).toBeTruthy(), SHEET_OPENS);
    answer("Priya");
    save();
    await vi.waitFor(() => {
      const submit = document.querySelector('dialog button[type="submit"]');
      expect(submit === null || submit.textContent!.includes("Saved")).toBe(true);
    });

    const { el, container } = await vi.waitFor(() => {
      const found = toastFor("Your RSVP for Mehndi has been recorded.");
      expect(found, "no toast element in the DOM at all").toBeTruthy();
      expect(found!.el.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
      return found!;
    });

    expect(
      fixedContainingBlockAncestor(container!),
      "the toast is trapped inside a transformed ancestor's stacking context",
    ).toBeNull();
    const painted = Number.parseInt(getComputedStyle(container!).zIndex, 10);
    expect(painted, "the toast stacks below the page's own furniture").toBeGreaterThan(
      Z_LAYER.HERO_CUE,
    );
    expect(painted, "the toast stacks above the consent layers").toBeLessThan(Z_LAYER.CONSENT);
    expect(container!.style.top, "the toast sits below the status bar").toBe(
      "env(safe-area-inset-top)",
    );
    expect(container!.matches(":popover-open"), "the toast never entered the top layer").toBe(true);

    const rect = el.getBoundingClientRect();
    expect(rect.width, "toast has no box").toBeGreaterThan(0);
    expect(rect.top, "toast is off the top of the viewport").toBeGreaterThanOrEqual(0);
    expect(rect.bottom, "toast is below the fold").toBeLessThanOrEqual(window.innerHeight);
    expect(rect.top, "toast is not anchored to the viewport top").toBeLessThan(200);
  });
  it("rises the welcome and shimmers its heading through the page's own swap", async () => {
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
      if (!eventsStarted) for (const entry of frame) seen.add(entry);
    }
    expect(eventsStarted, "the events' step never started").toBe(true);
    expect([...seen]).toEqual(
      expect.arrayContaining(["welcome DIV unlock-rise", "shimmer H2 unlock-shimmer"]),
    );
    await waitFor(() => expect(document.querySelector("[data-unlock]")).toBeNull(), {
      timeout: 5000,
    });
  });

  it("the code form comes back PAINTED after sign-out", async () => {
    await openByCode(Pack, []);

    const button = [...document.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("Sign out"),
    ) as HTMLButtonElement;
    expect(button, "the sign-out control is not rendered").toBeTruthy();
    expect(button.textContent).toBe("Not Sharma? Sign out");
    button.click();

    const input = document.querySelector("input[aria-label='Invitation code']") as HTMLInputElement;
    await waitFor(() => expect(input.checkVisibility()).toBe(true), { timeout: 3000 });

    expect(
      input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
      "the restored code form is in the layout but not painted",
    ).toBe(true);

    const wrapper = input.closest("form")?.parentElement as HTMLElement;
    expect(Number.parseFloat(getComputedStyle(wrapper).opacity)).toBe(1);

    expect(input.disabled).toBe(false);
    const rect = input.getBoundingClientRect();
    expect(rect.width, "the code field has no box").toBeGreaterThan(0);

    expect(document.activeElement, "focus did not follow the swap back to the form").toBe(input);
  });
});

describe("gala InvitePage — the claim panel on a wide screen", () => {
  beforeAll(() => wearFrame("gala"));

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("sits flush with the events column's left edge from md up", async () => {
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
    expect(cardBox.width).toBeLessThan(eventsBox.width);
    expect(Math.abs(cardBox.left - eventsBox.left)).toBeLessThanOrEqual(1);
  });
});

describe.each([
  ["classic", classicInvitePage, () => import("../../src/frames/classic/FaqSection")],
  ["gala", galaInvitePage, () => import("../../src/frames/gala/FaqSection")],
  ["atelier", atelierInvitePage, () => import("../../src/frames/atelier/FaqSection")],
] as const)("%s InvitePage — the FAQ in a real browser", (name, Pack, loadFaqSection) => {
  beforeAll(async () => {
    wearFrame(name);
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

    expect(first!.open).toBe(false);
    expect(firstAnswer.checkVisibility()).toBe(false);

    first!.querySelector("summary")!.click();
    expect(first!.open).toBe(true);
    expect(second!.open).toBe(false);
    expect(firstAnswer.checkVisibility()).toBe(true);
    expect(second!.querySelector("p")!.checkVisibility()).toBe(false);
    const lineHeight = Number.parseFloat(getComputedStyle(firstAnswer).lineHeight);
    expect(firstAnswer.getBoundingClientRect().height).toBeGreaterThanOrEqual(lineHeight * 2 - 1);

    const mark = (d: HTMLDetailsElement) => d.querySelector("summary [aria-hidden='true']")!;
    await waitFor(() => expect(getComputedStyle(mark(first!)).rotate).toBe("45deg"));
    expect(getComputedStyle(mark(second!)).rotate).toBe("none");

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
    summary.focus();
    expect(document.activeElement).toBe(summary);
    await userEvent.keyboard("{Enter}");
    expect((summary.parentElement as HTMLDetailsElement).open).toBe(true);
    await userEvent.keyboard(" ");
    expect((summary.parentElement as HTMLDetailsElement).open).toBe(false);
  });
});
