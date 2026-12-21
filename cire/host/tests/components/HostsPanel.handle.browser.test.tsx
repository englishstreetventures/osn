import { Input } from "@shared/ui/ui/input";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";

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

function routeApi() {
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return json({ error: "No OSN account with that handle" }, 404);
    if (url.includes("/handle-search")) return json({ profiles: [] });
    return json({ hosts: HOSTS, total: HOSTS.length, peopleLimit: null });
  });
}

async function renderPanel(ramp: Ramp) {
  document.documentElement.dataset.theme = ramp;
  routeApi();
  render(() => (
    <div class="bg-bg text-text @container/panel" style={{ padding: "16px" }}>
      <Input size="form" aria-label="Before" />
      <HostsPanel weddingId="wed_1" callerRole="owner" />
    </div>
  ));
  const input = (await screen.findByRole("combobox", { name: "OSN handle" })) as HTMLInputElement;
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
    expect(await screen.findByText("No OSN account found for @x.")).toBeTruthy();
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
