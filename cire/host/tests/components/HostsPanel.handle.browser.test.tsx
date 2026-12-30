import { eyebrowClass } from "@cire/ui/eyebrow";
import { Input } from "@shared/ui/ui/input";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_amy" }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));

import HostsPanel from "../../src/components/HostsPanel";
import { __resetHostsCache } from "../../src/lib/hosts-store";

const HOSTS = [
  { hostId: "whost_amy", osnProfileId: "usr_amy", handle: "amy", role: "owner", createdAt: 0 },
  { hostId: "whost_jo", osnProfileId: "usr_jo", handle: "jo", role: "editor", createdAt: 1 },
];

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

const FALLBACK_EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const CONNECTIONS = [
  { profileId: "usr_bea", handle: "bea", displayName: "Bea Lindqvist", connected: true },
  { profileId: "usr_cal", handle: "cal", displayName: null, connected: true },
];

function routeApi(profiles: unknown[] = []) {
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return json({ error: "No Musubi account with that handle" }, 404);
    if (url.includes("/handle-search")) return json({ profiles });
    return json({ hosts: HOSTS, total: HOSTS.length, peopleLimit: null });
  });
}

async function renderPanel(ramp: Ramp, profiles: unknown[] = []) {
  document.documentElement.dataset.theme = ramp;
  routeApi(profiles);
  render(() => (
    <div class="bg-bg text-text @container/panel" style={{ padding: "16px" }}>
      <Input size="form" aria-label="Before" />
      <HostsPanel weddingId="wed_1" callerRole="owner" />
    </div>
  ));
  const input = (await screen.findByRole("combobox", {
    name: "Musubi handle",
  })) as HTMLInputElement;
  const box = input.parentElement!;
  const at = box.querySelector<HTMLElement>('[aria-hidden="true"]')!;
  return { input, box, at };
}

function settle() {
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
  }
}

const color = (el: Element) => getComputedStyle(el).color;
const placeholderColor = (el: Element) => getComputedStyle(el, "::placeholder").color;

function resolved(inside: Element, property: "color" | "borderTopColor", value: string): string {
  const probe = document.createElement("span");
  probe.style.setProperty(property === "color" ? "color" : "border-top-color", value);
  inside.append(probe);
  const out = getComputedStyle(probe)[property];
  probe.remove();
  return out;
}

function classed(inside: Element, className: string) {
  const probe = document.createElement("span");
  probe.className = className;
  inside.append(probe);
  const style = getComputedStyle(probe);
  const out = {
    backgroundColor: style.backgroundColor,
    borderTopLeftRadius: style.borderTopLeftRadius,
    color: style.color,
    letterSpacing: style.letterSpacing,
  };
  probe.remove();
  return out;
}

function rgb(colors: string[]): [number, number, number] {
  expect(colors[0]).not.toMatch(/\/|rgba|transparent/);
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  for (const fill of colors) {
    context.fillStyle = fill;
    context.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
}

function luminance(channels: [number, number, number]) {
  const [lr, lg, lb] = channels.map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
}

function contrast(a: [number, number, number], b: [number, number, number]) {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function probed(property: "transitionDuration" | "transitionTimingFunction", value: string) {
  const probe = document.createElement("div");
  probe.style[property] = value;
  document.body.append(probe);
  const out = getComputedStyle(probe)[property];
  probe.remove();
  return out;
}

function ms(value: string): number {
  const v = value.trim().split(",")[0]!.trim();
  return v.endsWith("ms") ? Number.parseFloat(v) : Number.parseFloat(v) * 1000;
}

function watchTransitions() {
  const ran: { target: Element; property: string; duration: number; easing: string }[] = [];
  const listen = (event: TransitionEvent) => {
    const style = getComputedStyle(event.target as Element);
    ran.push({
      target: event.target as Element,
      property: event.propertyName,
      duration: ms(style.transitionDuration),
      easing: style.transitionTimingFunction,
    });
  };
  document.addEventListener("transitionrun", listen, true);
  return { ran, stop: () => document.removeEventListener("transitionrun", listen, true) };
}

const frames = (n = 2) =>
  new Promise<void>((resolve) => {
    const step = (left: number) =>
      requestAnimationFrame(() => (left <= 1 ? resolve() : step(left - 1)));
    step(n);
  });

afterEach(async () => {
  await commands.emulateMedia({ reducedMotion: "no-preference" });
  cleanup();
  authFetch.mockReset();
  __resetHostsCache();
  delete document.documentElement.dataset.theme;
});

describe("the add-host handle field's @", () => {
  it.each(RAMPS)(
    "is cire's secondary ink and the placeholder's while empty, and the text's once typed, %s",
    async (ramp) => {
      const { input, box, at } = await renderPanel(ramp);
      settle();
      expect(color(at)).toBe(placeholderColor(input));
      expect(color(at)).toBe(resolved(box, "color", "var(--ui-ink-secondary)"));
      expect(color(at)).not.toBe(color(input));

      await userEvent.type(input, "f");
      settle();
      expect(input.value).toBe("f");
      expect(color(at)).toBe(color(input));
      expect(color(at)).toBe(resolved(box, "color", "var(--ui-ink)"));
    },
  );

  it("fades on cire's fast duration and its ease-out, and not under reduced motion", async () => {
    const { input, at } = await renderPanel("dark");
    settle();
    const watch = watchTransitions();
    await userEvent.type(input, "f");
    await frames(2);
    watch.stop();
    const easeOut = probed("transitionTimingFunction", "var(--ease-out)");
    expect(easeOut).not.toBe(probed("transitionTimingFunction", FALLBACK_EASE_OUT));
    expect(
      watch.ran.filter((r) => r.target === at).map((r) => [r.property, r.duration, r.easing]),
    ).toEqual([["color", ms(probed("transitionDuration", "var(--dur-fast)")), easeOut]]);

    await commands.emulateMedia({ reducedMotion: "reduce" });
    await userEvent.clear(input);
    expect(getComputedStyle(at).transitionProperty).toBe("none");
  });
});

describe("the add-host handle field's box", () => {
  it.each(RAMPS)("draws cire's danger edge when no account has the handle, %s", async (ramp) => {
    const { input, box } = await renderPanel(ramp);
    await userEvent.type(input, "x");
    await userEvent.click(screen.getByRole("button", { name: "Add host" }));
    expect(await screen.findByText("No Musubi account found for @x.")).toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    settle();
    expect(getComputedStyle(box).borderTopColor).toBe(
      resolved(box, "borderTopColor", "var(--ui-danger)"),
    );
  });

  it("rings on keyboard focus as a plain form Input does, with no outline on the input", async () => {
    const { input, box } = await renderPanel("dark");
    const before = screen.getByRole("textbox", { name: "Before" });
    expect(getComputedStyle(box).boxShadow).toBe("none");

    await userEvent.click(before);
    await userEvent.tab();
    expect(document.activeElement).toBe(input);
    settle();
    const ring = getComputedStyle(box).boxShadow;
    const outline = getComputedStyle(input).outlineStyle;

    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(before);
    settle();
    const beforeRing = getComputedStyle(before).boxShadow;
    expect(beforeRing).not.toBe("none");
    expect([ring, outline]).toEqual([beforeRing, "none"]);
  });
});

describe("the add-host suggestion list", () => {
  it.each(RAMPS)(
    "floats on the raised surface under an eyebrow, and rings the keyboard's row at 3:1 or more, %s",
    async (ramp) => {
      const [width, height] = [window.innerWidth, window.innerHeight];
      await page.viewport(1280, 900);
      try {
        const { input } = await renderPanel(ramp, CONNECTIONS);
        await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
        await userEvent.tab();
        const list = await screen.findByRole("listbox", { name: "Your Musubi connections" });
        const panel = list.parentElement!;
        const label = screen.getByText("From your Musubi connections");

        await userEvent.keyboard("{ArrowDown}");
        const [first, second] = screen.getAllByRole("option");
        expect(input.getAttribute("aria-activedescendant")).toBe(first!.id);
        settle();

        const eyebrow = classed(panel, eyebrowClass({ tone: "muted" }));
        const wash = classed(panel, "bg-gold/10");
        const panelStyle = getComputedStyle(panel);
        const row = getComputedStyle(first!);
        expect([
          panelStyle.backgroundColor,
          getComputedStyle(label).letterSpacing,
          getComputedStyle(label).color,
          row.backgroundColor,
          row.borderTopLeftRadius,
          getComputedStyle(second!).backgroundColor,
          panelStyle.paddingTop,
        ]).toEqual([
          classed(panel, "bg-surface-raised").backgroundColor,
          eyebrow.letterSpacing,
          eyebrow.color,
          wash.backgroundColor,
          "6px",
          "rgba(0, 0, 0, 0)",
          "6px",
        ]);

        expect([row.outlineStyle, row.outlineWidth, row.outlineOffset, row.outlineColor]).toEqual([
          "solid",
          "2px",
          "-2px",
          resolved(panel, "color", "var(--ui-focus)"),
        ]);
        expect(getComputedStyle(second!).outlineStyle).toBe("none");
        const ground = rgb([panelStyle.backgroundColor]);
        const washed = rgb([panelStyle.backgroundColor, row.backgroundColor]);
        const ring = rgb([row.outlineColor]);
        expect(Math.min(contrast(ring, ground), contrast(ring, washed))).toBeGreaterThanOrEqual(3);
        const handle = screen.getByText("@bea");
        const name = screen.getByText("Bea Lindqvist");
        for (const text of [handle, name]) {
          const ink = rgb([panelStyle.backgroundColor, row.backgroundColor, color(text)]);
          expect(contrast(ink, washed)).toBeGreaterThanOrEqual(4.5);
        }
        input.scrollIntoView({ block: "start" });
        await page.screenshot({
          path: `__screenshots__/HostsPanel.handle.browser.test.tsx/suggestions-keyboard-${ramp}.png`,
        });
      } finally {
        await page.viewport(width, height);
      }
    },
  );

  it("washes the row under the pointer without the keyboard's ring, until an arrow key moves it", async () => {
    await renderPanel("dark", CONNECTIONS);
    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    await screen.findByRole("listbox", { name: "Your Musubi connections" });
    const [first, second] = screen.getAllByRole("option");
    const ringed = () =>
      [first!, second!].map((row) => getComputedStyle(row).outlineStyle !== "none");
    await userEvent.hover(second!);
    settle();
    expect(second!.getAttribute("aria-selected")).toBe("true");
    expect(getComputedStyle(second!).backgroundColor).toBe(
      classed(second!.parentElement!, "bg-gold/10").backgroundColor,
    );
    await userEvent.keyboard("{Shift}");
    expect(ringed()).toEqual([false, false]);

    await userEvent.keyboard("{ArrowUp}");
    expect(ringed()).toEqual([true, false]);

    await userEvent.hover(first!);
    expect(ringed()).toEqual([false, false]);
    await userEvent.keyboard("{ArrowDown}");
    expect(ringed()).toEqual([false, true]);

    await userEvent.hover(second!);
    await userEvent.hover(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    await userEvent.keyboard("{ArrowDown}");
    await screen.findByRole("listbox", { name: "Your Musubi connections" });
    const [reopened, other] = screen.getAllByRole("option");
    expect([reopened!, other!].map((row) => getComputedStyle(row).outlineStyle !== "none")).toEqual(
      [true, false],
    );
  });

  it("fades a row's wash under the pointer on cire's fast duration and ease-out, and moves the keyboard's row at once", async () => {
    await renderPanel("dark", CONNECTIONS);
    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    await screen.findByRole("listbox", { name: "Your Musubi connections" });
    const [first, second] = screen.getAllByRole("option");
    settle();

    const onRows = (watch: ReturnType<typeof watchTransitions>) =>
      watch.ran.filter((r) => r.target === first || r.target === second);
    const hovering = watchTransitions();
    await userEvent.hover(second!);
    await frames(2);
    hovering.stop();
    const fade = [
      "background-color",
      ms(probed("transitionDuration", "var(--dur-fast)")),
      probed("transitionTimingFunction", "var(--ease-out)"),
    ];
    expect(onRows(hovering).map((r) => [r.property, r.duration, r.easing])).toEqual([fade]);

    settle();
    const keying = watchTransitions();
    await userEvent.keyboard("{ArrowUp}");
    await frames(2);
    keying.stop();
    expect(getComputedStyle(first!).outlineStyle).toBe("solid");
    expect(onRows(keying)).toEqual([]);
  });

  it("rings the row the pointer left, so Enter never picks a row shown by the wash alone", async () => {
    await renderPanel("light", CONNECTIONS);
    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    await screen.findByRole("listbox", { name: "Your Musubi connections" });
    const [first, second] = screen.getAllByRole("option");
    await userEvent.hover(first!);
    await userEvent.hover(second!);
    expect(second!.getAttribute("aria-selected")).toBe("true");
    expect(getComputedStyle(second!).outlineStyle).toBe("none");
    await userEvent.hover(screen.getByRole("textbox", { name: "Before" }));
    expect(second!.getAttribute("aria-selected")).toBe("true");
    expect(getComputedStyle(second!).outlineStyle).toBe("solid");
  });

  it("scrolls the keyboard's row into view, with the pointer resting on the list", async () => {
    const many = Array.from({ length: 8 }, (_, n) => ({
      profileId: `usr_${n}`,
      handle: `guest${n}`,
      displayName: `Guest ${n}`,
      connected: true,
    }));
    await renderPanel("dark", many);
    await userEvent.click(screen.getByRole("textbox", { name: "Before" }));
    await userEvent.tab();
    const list = await screen.findByRole("listbox", { name: "Your Musubi connections" });
    const rows = screen.getAllByRole("option");
    await userEvent.hover(rows[0]!);
    await userEvent.keyboard("{ArrowDown}");
    expect(list.scrollTop).toBe(0);
    for (let n = 1; n < 7; n++) await userEvent.keyboard("{ArrowDown}");
    await frames(2);
    const last = rows[7]!;
    expect(last.getAttribute("aria-selected")).toBe("true");
    expect(getComputedStyle(last).outlineStyle).toBe("solid");
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    const [view, row] = [list.getBoundingClientRect(), last.getBoundingClientRect()];
    expect(row.top).toBeGreaterThanOrEqual(view.top);
    expect(row.bottom).toBeLessThanOrEqual(view.bottom + 0.5);

    await userEvent.keyboard("{ArrowDown}");
    expect(rows[0]!.getAttribute("aria-selected")).toBe("true");
    expect(list.scrollTop).toBe(0);

    await userEvent.keyboard("{ArrowUp}");
    expect(last.getAttribute("aria-selected")).toBe("true");
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      list.getBoundingClientRect().bottom + 0.5,
    );
  });
});
