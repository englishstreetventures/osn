import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: vi.fn() }) }));

import ModuleSidebar from "../../src/components/ModuleSidebar";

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
      const label = row.querySelector("span")!;
      const pill = row.parentElement!.querySelector("span[aria-hidden='true']")!;
      const measured = ratio(label, [getComputedStyle(pill).backgroundColor]);
      expect(measured, `rail label measured ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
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
