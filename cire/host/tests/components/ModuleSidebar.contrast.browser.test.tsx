import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, render } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: vi.fn() }) }));

import ModuleSidebar from "../../src/components/ModuleSidebar";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";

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

function ancestorLayers(element: Element): string[] {
  const layers: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") layers.push(bg);
  }
  return layers.toReversed();
}

function ratio(label: Element, extraBackdrop: readonly string[] = []): number {
  const backdrop = composite([...ancestorLayers(label), ...extraBackdrop]);
  const ink = composite([backdrop, getComputedStyle(label).color]);
  return contrastRatio(ink, backdrop)!;
}

function mountAt(width: number) {
  return render(() => (
    <div class="@container/shell" style={{ width: `${width}px` }}>
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="guests"
        tier="crimson"
        onSelect={() => {}}
      />
    </div>
  ));
}

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ colorScheme: "no-preference" });
});

describe("ModuleSidebar — the selected label, as painted", () => {
  beforeAll(async () => {
    await import("../../src/components/MenuSheet");
  });
  for (const scheme of ["light", "dark"] as const) {
    it(`reads at 4.5:1 or more on the rail's pill in the ${scheme} theme`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const { container } = mountAt(1200);
      const row = container.querySelector("nav button[aria-current='page']")!;
      const label = row.querySelector("[data-rail-label]")!;
      const pill = row.parentElement!.querySelector("span[aria-hidden='true']")!;
      const measured = ratio(label, [getComputedStyle(pill).backgroundColor]);
      expect(measured, `rail label measured ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
    });

    it(`draws the open row's icon and bar at 3:1 or more in the ${scheme} theme`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const { container } = mountAt(1200);
      const row = container.querySelector("nav button[aria-current='page']")!;
      const pill = row.parentElement!.querySelector("span[aria-hidden='true']")!;
      const pillGround = getComputedStyle(pill).backgroundColor;
      const ground = composite([...ancestorLayers(row), pillGround]);
      const icon = getComputedStyle(row.querySelector("svg")!);
      const share = Number(icon.opacity) * 100;
      const drawn = composite([ground, `color-mix(in srgb, ${icon.color} ${share}%, transparent)`]);
      const bar = composite([
        ground,
        getComputedStyle(pill.querySelector("span")!).backgroundColor,
      ]);
      expect(contrastRatio(drawn, ground)!).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      expect(contrastRatio(bar, ground)!).toBeGreaterThanOrEqual(WCAG_UI_MIN);
    });

    it(`reads at 4.5:1 or more on the menu's selected tile in the ${scheme} theme`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      mountAt(375);
      document
        .querySelector<HTMLButtonElement>("button[aria-label$='open wedding navigation']")!
        .click();
      await vi.waitFor(() => {
        if (!document.querySelector("[role='dialog'] button[aria-current='page']")) {
          throw new Error("menu not open");
        }
      });
      const tile = document.querySelector("[role='dialog'] button[aria-current='page']")!;
      const label = tile.querySelector("span")!;
      const measured = ratio(label);
      expect(measured, `menu label measured ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
    });
  }
});

describe("ModuleSidebar — a row's count, its plan and its dot, as painted", () => {
  beforeEach(() => localStorage.removeItem(RAIL_PREFERENCE_KEY));
  afterEach(() => localStorage.removeItem(RAIL_PREFERENCE_KEY));
  const COUNTS = {
    guests: { shown: "84/120", spoken: "84 of 120 replied" },
    checklist: { shown: "6 due", spoken: "6 tasks due within 14 days" },
  };
  const mount = (tier: "ivory" | "gold" = "ivory") =>
    render(() => (
      <div class="@container/shell" style={{ width: "1200px" }}>
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="guests"
          tier={tier}
          counts={COUNTS}
          onSelect={() => {}}
        />
      </div>
    ));
  const rowNamed = (container: HTMLElement, name: RegExp) =>
    [...container.querySelectorAll<HTMLElement>("nav button")].find((b) =>
      name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
    )!;
  const pillGround = (row: Element) =>
    getComputedStyle(row.parentElement!.querySelector("span[aria-hidden='true']")!).backgroundColor;

  for (const scheme of ["light", "dark"] as const) {
    it(`reads a count at 4.5:1 at rest, under the pointer and on the open row's pill, ${scheme}`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const { container } = mount("gold");
      const checklist = rowNamed(container, /^Checklist/);
      const count = checklist.querySelector("[data-rail-count]")!;
      const rest = ratio(count);
      await userEvent.hover(checklist);
      await Promise.all(checklist.getAnimations().map((animation) => animation.finished));
      const hovered = ratio(count);
      const active = rowNamed(container, /^Guests/);
      const onPill = ratio(active.querySelector("[data-rail-count]")!, [pillGround(active)]);
      for (const [where, measured] of [
        ["at rest", rest],
        ["under the pointer", hovered],
        ["on the pill", onPill],
      ] as const) {
        expect(measured, `count ${where} ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          WCAG_TEXT_MIN,
        );
      }
    });

    it(`reads a locked row's name and its plan at 4.5:1, ${scheme}`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const { container } = mount();
      for (const name of [/^Checklist/, /^Vendors/]) {
        const row = rowNamed(container, name);
        const label = ratio(row.querySelector("[data-rail-label]")!);
        const plan = ratio(row.querySelector("[data-rail-plan-pill]")!);
        expect(label, `${name} label ${label.toFixed(2)}:1`).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
        expect(plan, `${name} plan ${plan.toFixed(2)}:1`).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      }
    });

    it(`draws the collapsed dot at 3:1 on the rail's ground, ${scheme}`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const { container } = mount();
      container.querySelector<HTMLButtonElement>("button[aria-label='Collapse sidebar']")!.click();
      flush();
      const dot = rowNamed(container, /^Guests/).querySelector("[data-rail-dot]")!;
      const ground = composite(ancestorLayers(dot.parentElement!));
      const measured = contrastRatio(getComputedStyle(dot).backgroundColor, ground)!;
      expect(measured, `dot ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(WCAG_UI_MIN);
    });
  }
});
