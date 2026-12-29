import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => ({ markSeq: 1, rows: [{ guestId: "g1", eventId: null }] }),
  markRsvpChangesSeen: async () => {},
}));

import RsvpView from "../../src/components/RsvpView";
import { resetViewCaches } from "../test-support/view-caches";

const reply = (guestId: string, firstName: string, extra: Record<string, unknown> = {}) => ({
  guestId,
  firstName,
  lastName: "Test",
  familyName: "Test",
  familyCode: "TEST-CODE-1",
  plusOneOf: null,
  plusOneOfName: null,
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  consentSource: "guest",
  ...extra,
});

const PAYLOAD = {
  events: [
    {
      id: "evt_1",
      name: "Ceremony",
      invited: 4,
      attending: 4,
      declined: 0,
      maybe: 0,
      responded: 4,
      noResponse: 0,
      guests: [
        reply("g1", "Ada", { submittedBy: { guestId: "g1", firstName: "Ada", viaLink: true } }),
        reply("g2", "Bo", { consentSource: "organiser_attested" }),
        reply("g3", "Cleo", { statusRecordedByHost: true, dietary: "No nuts" }),
        reply("g4", "Dev", {
          consentSource: "inviter_attested",
          plusOneOf: "g3",
          plusOneOfName: "Cleo Test",
        }),
      ],
      unresponded: [],
    },
  ],
};

const BADGES = [
  ["New", "Changed by the guest since you last looked"],
  ["linked musubi", "Sent from a signed-in linked musubi account"],
  ["Host-entered", "Recorded by a host (phone/paper RSVP)"],
  [
    "Host-updated",
    "A host last set this status. The dietary requirements are still the ones the guest or their household gave.",
  ],
  [
    "Household-entered",
    "Given by the household that brought them, not by the plus-one. A host may have changed the status since; the dietary requirements are the household's.",
  ],
] as const;

async function renderTable() {
  authFetch.mockResolvedValue(
    new Response(JSON.stringify(PAYLOAD), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  await page.viewport(1280, 800);
  render(() => <RsvpView weddingId="wed_1" />);
  await vi.waitFor(() => {
    for (const [word] of BADGES) expect(inTable().getByText(word)).toBeTruthy();
  });
  await document.fonts.ready;
}

interface AXNode {
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  description?: { value: string };
}

interface Frame {
  frame: { id: string; url: string };
  childFrames?: Frame[];
}

async function accessibilityTree(): Promise<AXNode[]> {
  const session = cdp();
  const { frameTree } = (await session.send("Page.getFrameTree")) as { frameTree: Frame };
  const find = (node: Frame): Frame | undefined =>
    node.frame.url === location.href ? node : node.childFrames?.map(find).find(Boolean);
  const own = find(frameTree);
  if (!own) throw new Error(`no frame at ${location.href}`);
  const { nodes } = (await session.send("Accessibility.getFullAXTree", {
    frameId: own.frame.id,
  })) as { nodes: AXNode[] };
  return nodes;
}

function handedOver(nodes: AXNode[], explanation: string) {
  const texts = nodes.filter(
    (node) =>
      !node.ignored && node.role?.value === "StaticText" && node.name?.value === explanation,
  );
  const descriptions = nodes.filter((node) => node.description?.value === explanation);
  return [explanation, texts.length, descriptions.length];
}

function composite(layers: readonly string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

const inTable = () => within(document.querySelector<HTMLElement>("tbody")!);

const panel = () => document.querySelector<HTMLElement>('[role="tooltip"]');

const badgeOf = (word: string): HTMLElement => {
  const named = inTable().getByText(word);
  return named.closest<HTMLElement>("[data-provenance]") ?? named;
};

const triggerOf = (word: string): HTMLButtonElement => badgeOf(word).closest("button")!;

type Rgb = [number, number, number];

function rgbOf(color: string): Rgb {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

async function pixels(base64: string) {
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height).data;
  const at = (x: number, y: number): Rgb => {
    const i = (y * image.width + x) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  };
  return { width: image.width, height: image.height, at };
}

const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

async function ringSides(trigger: HTMLElement) {
  const badge = trigger.firstElementChild as HTMLElement;
  const line = trigger.closest<HTMLElement>("[data-meta]")!;
  const shot: unknown = await page.screenshot({ element: line, save: false, base64: true });
  const img = await pixels(typeof shot === "string" ? shot : (shot as { base64: string }).base64);
  const clip = line.getBoundingClientRect();
  const own = badge.getBoundingClientRect();
  const scale = img.width / clip.width;
  const ring = rgbOf(getComputedStyle(badge).outlineColor);
  const left = Math.round((own.left - clip.left) * scale);
  const right = Math.round((own.right - clip.left) * scale) - 1;
  const top = Math.round((own.top - clip.top) * scale);
  const bottom = Math.round((own.bottom - clip.top) * scale) - 1;
  const inside = left >= 0 && top >= 0 && right < img.width && bottom < img.height;
  const painted = (x: number, y: number) => distance(img.at(x, y), ring) < 48;
  const share = (points: [number, number][], across: [number, number]) =>
    points.filter(([x, y]) => painted(x, y) || painted(x + across[0], y + across[1])).length /
    points.length;
  const span = (from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  return {
    inside,
    top: share(
      span(left + 2, right - 2).map((x) => [x, Math.max(top, 0)]),
      [0, 1],
    ),
    bottom: share(
      span(left + 2, right - 2).map((x) => [x, Math.min(bottom, img.height - 1)]),
      [0, -1],
    ),
    left: share(
      span(top + 2, bottom - 2).map((y) => [Math.max(left, 0), y]),
      [1, 0],
    ),
    right: share(
      span(top + 2, bottom - 2).map((y) => [Math.min(right, img.width - 1), y]),
      [-1, 0],
    ),
  };
}

async function hoverBadge(word: string): Promise<HTMLElement> {
  await userEvent.hover(badgeOf(word));
  const open = await vi.waitFor(
    () => {
      const found = panel();
      if (!found) throw new Error(`no panel after hovering ${word}`);
      return found;
    },
    { timeout: 3000 },
  );
  await Promise.all(open.getAnimations().map((animation) => animation.finished));
  return open;
}

async function moveAway() {
  await userEvent.hover(screen.getByRole("tab", { name: /^Ceremony,/ }));
  await vi.waitFor(() => expect(panel()).toBeNull(), { timeout: 3000 });
}

afterEach(async () => {
  resetViewCaches();
  if (panel()) await moveAway();
  delete document.documentElement.dataset.theme;
  cleanup();
  authFetch.mockReset();
});

describe("the RSVP table's badge explanations", () => {
  it("paints none of them", async () => {
    await renderTable();
    for (const [, explanation] of BADGES) {
      const box = screen.getByText(explanation).getBoundingClientRect();
      expect([explanation, box.width <= 1 && box.height <= 1]).toEqual([explanation, true]);
    }
  });

  it("hands each one to a screen reader once, as its badge's description, in the case it was written", async () => {
    await renderTable();
    const nodes = await accessibilityTree();
    for (const [, explanation] of BADGES) {
      expect(handedOver(nodes, explanation)).toEqual([explanation, 0, 1]);
    }
  });

  it.each(["light", "dark"] as const)(
    "shows each one on hover, on top and readable, in the %s theme",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      await renderTable();
      expect(panel()).toBeNull();
      for (const [word, explanation] of BADGES) {
        const badge = badgeOf(word);
        expect([word, triggerOf(word).tabIndex]).toEqual([word, 0]);

        const open = await hoverBadge(word);
        expect([word, open.textContent]).toEqual([word, explanation]);
        const box = open.getBoundingClientRect();
        const inView =
          box.width > 0 &&
          box.height > 0 &&
          box.left >= 0 &&
          box.top >= 0 &&
          box.right <= innerWidth &&
          box.bottom <= innerHeight;
        expect([word, inView]).toEqual([word, true]);
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        expect([word, open.contains(hit)]).toEqual([word, true]);
        const own = badge.getBoundingClientRect();
        const overlaps =
          box.left < own.right &&
          box.right > own.left &&
          box.top < own.bottom &&
          box.bottom > own.top;
        expect([word, overlaps]).toEqual([word, false]);
        expect([word, getComputedStyle(open).opacity]).toEqual([word, "1"]);
        const { backgroundColor, color } = getComputedStyle(open);
        const ground = composite(["white", backgroundColor]);
        expect([word, ground]).toEqual([word, composite(["black", backgroundColor])]);
        const ratio = contrastRatio(composite([ground, color]), ground)!;
        expect([word, ratio >= WCAG_TEXT_MIN]).toEqual([word, true]);

        const frame = document.createElement("div");
        frame.style.cssText = "position:fixed;inset:0;pointer-events:none";
        document.body.append(frame);
        await page.screenshot({
          path: `__screenshots__/RsvpView.badges.browser.test.tsx/hover-${theme}-${word.toLowerCase().replace(/\W+/g, "-")}.png`,
          element: frame,
        });
        frame.remove();
        await moveAway();
      }
    },
  );

  it("hands each one over once while its panel is open", async () => {
    await renderTable();
    for (const [word, explanation] of BADGES) {
      await hoverBadge(word);
      const nodes = await accessibilityTree();
      const panels = nodes.filter((node) => !node.ignored && node.role?.value === "tooltip");
      expect([word, panels.length]).toEqual([word, 0]);
      expect(handedOver(nodes, explanation)).toEqual([explanation, 0, 1]);
      await moveAway();
    }
  });
});

describe("the RSVP table's badges from the keyboard", () => {
  it("reaches every badge by Tab, in the order of the rows, and shows its explanation at once", async () => {
    await renderTable();
    const triggers = [...document.querySelectorAll<HTMLElement>("tbody [data-meta] button")];
    expect(triggers.map((t) => t.firstElementChild!.textContent?.trim())).toHaveLength(
      BADGES.length,
    );
    const explained = new Map<string, string>(BADGES);
    const reached: [string, string | null][] = [];
    document.body.focus();
    for (let n = 0; n < 120 && reached.length < triggers.length; n++) {
      await userEvent.tab();
      const at = document.activeElement as HTMLElement | null;
      if (!at || !triggers.includes(at)) continue;
      const word = BADGES.find(([w]) => at.contains(badgeOf(w)))![0];
      const open = await vi.waitFor(
        () => {
          const found = panel();
          if (!found) throw new Error(`no panel on ${word}`);
          return found;
        },
        { timeout: 1000 },
      );
      expect([word, open.getAnimations().length]).toEqual([word, 0]);
      reached.push([word, open.textContent]);
    }
    expect(reached.map(([w]) => w)).toEqual(
      triggers.map((t) => BADGES.find(([w]) => t.contains(badgeOf(w)))![0]),
    );
    for (const [word, text] of reached) expect([word, text]).toEqual([word, explained.get(word)]);
    (document.activeElement as HTMLElement).blur();
  });

  it.each(["light", "dark"] as const)(
    "rings a focused badge on all four sides, inside the line that clips it, in the %s theme",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      await renderTable();
      for (const [word] of BADGES) {
        const trigger = triggerOf(word);
        const line = trigger.closest<HTMLElement>("[data-meta]")!;
        expect(getComputedStyle(line).overflow).toBe("hidden");
        trigger.previousElementSibling?.closest("button")?.focus();
        document.body.focus();
        trigger.focus({ focusVisible: true } as FocusOptions);
        expect([word, trigger.matches(":focus-visible")]).toEqual([word, true]);
        await new Promise(requestAnimationFrame);
        expect([word, await ringSides(trigger)]).toEqual([
          word,
          {
            inside: true,
            top: expect.toSatisfy((n: number) => n >= 0.9),
            bottom: expect.toSatisfy((n: number) => n >= 0.9),
            left: expect.toSatisfy((n: number) => n >= 0.9),
            right: expect.toSatisfy((n: number) => n >= 0.9),
          },
        ]);
        await page.screenshot({
          path: `__screenshots__/RsvpView.badges.browser.test.tsx/focus-${theme}-${word.toLowerCase().replace(/\W+/g, "-")}.png`,
          element: trigger.closest("tr")!,
        });
        trigger.blur();
      }
    },
  );
});

describe("the reply key's panel", () => {
  it("keeps lining up with the key's end beside the window's left edge, slid inside it", async () => {
    authFetch.mockResolvedValue(
      new Response(JSON.stringify(PAYLOAD), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await page.viewport(1280, 800);
    render(() => (
      <div style={{ width: "260px" }}>
        <RsvpView weddingId="wed_1" />
      </div>
    ));
    const key = await screen.findByRole("button", { name: "What the reply icons mean" });
    expect(key.getBoundingClientRect().right).toBeLessThan(288);
    await userEvent.click(key);
    const dialog = await screen.findByRole("dialog", { name: "What the reply icons mean" });
    await Promise.all(dialog.getAnimations().map((a) => a.finished));

    expect(dialog.dataset.align).toBe("end");
    expect(getComputedStyle(dialog).transformOrigin).toBe(`${dialog.offsetWidth}px 0px`);
    const at = dialog.getBoundingClientRect();
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.right).toBeGreaterThan(key.getBoundingClientRect().right + 1);
  });

  it("puts the key's panel in the page right after the key, where a screen reader reads it next", async () => {
    authFetch.mockResolvedValue(
      new Response(JSON.stringify(PAYLOAD), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const { container } = render(() => <RsvpView weddingId="wed_1" />);
    const key = await screen.findByRole("button", { name: "What the reply icons mean" });
    await userEvent.click(key);
    const dialog = await screen.findByRole("dialog", { name: "What the reply icons mean" });

    expect(container.contains(dialog)).toBe(true);
    expect(key.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("leaves in one frame with a transition running inside it", async () => {
    await renderTable();
    await userEvent.click(screen.getByRole("button", { name: "What the reply icons mean" }));
    const dialog = await screen.findByRole("dialog", { name: "What the reply icons mean" });
    expect(dialog.hasAttribute("data-open")).toBe(true);
    await Promise.all(dialog.getAnimations().map((a) => a.finished));

    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      const line = dialog.querySelector("li")!;
      line.classList.add("slow-fade");
      void getComputedStyle(line).opacity;
      line.style.opacity = "0.5";
      expect(line.getAnimations().length).toBeGreaterThan(0);

      await userEvent.keyboard("{Escape}");
      await new Promise(requestAnimationFrame);
      expect(dialog.isConnected).toBe(false);
    } finally {
      slow.remove();
    }
  });
});
