import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: vi.fn() }) }));

import TopBar from "../../src/components/TopBar";
import type { WeddingSummary } from "../../src/lib/wedding-summary";

const SESSION = {
  osnProfileId: "usr_1",
  email: "alex@example.com",
  handle: "alex",
  displayName: "Alex Host",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

const RUTH: WeddingSummary = {
  id: "wed_1",
  slug: "ruth-and-vik",
  displayName: "Ruth & Vik",
  role: "owner",
  tier: "ivory",
  entitlements: [],
  guestCap: 100,
};

const CONTENT = { black: "rgb(0, 0, 0)", white: "rgb(255, 255, 255)" } as const;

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

const MARK = "button[aria-label^='Cire — '] > span";

function wordsIn(bar: Element): Element[] {
  return [...bar.querySelectorAll("*")].filter((el) => {
    const own = [...el.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== "",
    );
    const box = el.getBoundingClientRect();
    const drawn = own || el.matches(MARK);
    return drawn && el.checkVisibility() && box.width > 1 && box.height > 1;
  });
}

function groundsUnder(el: Element, bar: Element): string[] {
  const probe = document.createElement("style");
  probe.textContent = "header, header * { pointer-events: auto !important; }";
  document.head.append(probe);
  const box = el.getBoundingClientRect();
  const stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  probe.remove();
  const from = stack.findIndex((node) => node === el || el.contains(node));
  const grounds: string[] = [];
  for (const node of stack.slice(from)) {
    if (bar.contains(node)) grounds.unshift(getComputedStyle(node).backgroundColor);
  }
  return grounds;
}

function painted(token: string): string {
  const probe = document.createElement("span");
  probe.style.color = `var(${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

interface Reading {
  line: string;
  ratio: number;
  floor: number;
}

function readings(bar: Element, content: string): Reading[] {
  const faint = painted("--text-faint");
  return wordsIn(bar).map((el) => {
    const grounds = groundsUnder(el, bar);
    const under = composite([content, ...grounds]);
    const ink = getComputedStyle(el).color;
    const ratio = contrastRatio(composite([under, ink]), under)!;
    const floor = ink === faint ? ORNAMENT_MIN : WCAG_TEXT_MIN;
    return {
      line: `${el.textContent!.trim() || "mark"}: ${ratio.toFixed(2)} (${floor}:1)`,
      ratio,
      floor,
    };
  });
}

const ORNAMENT_MIN = 3;

function mount(wedding: WeddingSummary | null) {
  return render(() => (
    <div class="@container/frame">
      <TopBar
        session={SESSION}
        wedding={wedding}
        weddings={[RUTH]}
        sectionLabel="All weddings"
        onWedding={() => {}}
        onAll={() => {}}
        onSecurity={() => {}}
        onRemoveData={() => {}}
        onSignOut={() => {}}
        onOpenPalette={() => {}}
      />
    </div>
  ));
}

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ colorScheme: "no-preference" });
});

describe("the host top bar's words, over what scrolls beneath it", () => {
  for (const scheme of ["light", "dark"] as const) {
    for (const [content, colour] of Object.entries(CONTENT)) {
      for (const wedding of [RUTH, null]) {
        const where = wedding ? "in a wedding" : "on the wedding list";
        it(`read 4.5:1 or more over ${content} in the ${scheme} theme, ${where}`, async () => {
          await page.viewport(1280, 800);
          await commands.emulateMedia({ colorScheme: scheme });
          const { container } = mount(wedding);
          const bar = container.querySelector("header")!;
          const measured = readings(bar, colour);
          expect(measured.length, "no words found in the bar").toBeGreaterThan(4);
          expect(measured.filter((r) => r.line.startsWith("mark:"))).toHaveLength(2);
          const all = measured.map((r) => r.line).join(" · ");
          const below = measured.filter((r) => r.ratio < r.floor).map((r) => r.line);
          expect(below, `measured ${all}`).toEqual([]);
        });
      }
    }
  }
});

describe("the top bar's actions", () => {
  it("draws ⌘K as a 36px pill led by a 16px magnifier, and Preview invite as an outline", async () => {
    await page.viewport(1280, 800);
    mount(RUTH);
    const palette = screen.getByRole("button", { name: "Search and jump to" });
    const box = palette.getBoundingClientRect();
    expect(box.height).toBe(36);
    const probe = document.createElement("div");
    probe.style.cssText = "border:1px solid var(--border);background:var(--pill-ground)";
    document.body.append(probe);
    expect(getComputedStyle(palette).borderTopColor).toBe(getComputedStyle(probe).borderTopColor);
    expect(getComputedStyle(palette).backgroundColor).toBe(getComputedStyle(probe).backgroundColor);
    probe.remove();
    expect(Number.parseFloat(getComputedStyle(palette).borderTopLeftRadius)).toBeGreaterThanOrEqual(
      18,
    );
    const glyph = palette.querySelector("svg")!.getBoundingClientRect();
    expect([glyph.width, glyph.height]).toEqual([16, 16]);
    const words = palette.lastElementChild!.getBoundingClientRect();
    expect(Math.abs(glyph.left - box.left - (box.right - words.right))).toBeLessThanOrEqual(1);

    const preview = screen.getByRole("button", { name: "Preview invite" });
    const rest = getComputedStyle(preview).backgroundColor;
    await userEvent.hover(preview);
    await vi.waitFor(() => expect(preview.getAnimations()).toEqual([]));
    expect(getComputedStyle(preview).backgroundColor).toBe(rest);
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`lifts ⌘K's ground under the pointer, in the body ink with a gold edge, its words at 4.5:1, ${scheme}`, async () => {
      await page.viewport(1280, 800);
      await commands.emulateMedia({ colorScheme: scheme });
      const { container } = mount(RUTH);
      const bar = container.querySelector("header")!;
      const palette = screen.getByRole("button", { name: "Search and jump to" });
      await userEvent.hover(palette);
      const probe = document.createElement("div");
      probe.style.cssText =
        "border:1px solid var(--gold);background-color:color-mix(in oklab, var(--surface) 60%, transparent);color:var(--text)";
      document.body.append(probe);
      const want = getComputedStyle(probe);
      const style = getComputedStyle(palette);
      await vi.waitFor(() => {
        expect(palette.getAnimations()).toEqual([]);
        expect([style.borderTopColor, style.backgroundColor, style.color]).toEqual([
          want.borderTopColor,
          want.backgroundColor,
          want.color,
        ]);
      });
      probe.remove();
      for (const [content, colour] of Object.entries(CONTENT)) {
        const words = readings(bar, colour).filter((r) => r.line.startsWith("⌘K"));
        expect(words.map((r) => [content, r.ratio >= WCAG_TEXT_MIN, r.line])).toEqual([
          [content, true, words[0]?.line],
        ]);
      }
    });
  }

  it("draws ⌘K on a narrow bar as a 36px circle round its magnifier, still named", async () => {
    await page.viewport(390, 844);
    mount(RUTH);
    const palette = screen.getByRole("button", { name: "Search and jump to" });
    const box = palette.getBoundingClientRect();
    expect([box.width, box.height]).toEqual([36, 36]);
    expect(Number.parseFloat(getComputedStyle(palette).borderTopLeftRadius)).toBeGreaterThanOrEqual(
      18,
    );
    const glyph = palette.querySelector("svg")!.getBoundingClientRect();
    expect(Math.abs(glyph.left + glyph.width / 2 - (box.left + box.width / 2))).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(glyph.top + glyph.height / 2 - (box.top + box.height / 2))).toBeLessThanOrEqual(
      1,
    );
  });
});
