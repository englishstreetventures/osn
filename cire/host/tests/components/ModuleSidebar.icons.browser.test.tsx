import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../../src/styles/global.css";

vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));

import ModuleSidebar from "../../src/components/ModuleSidebar";
import { MODULE_NAV } from "../../src/lib/module-nav";

function mountAt(width: number) {
  return render(() => (
    <div class="@container/shell" style={{ width: `${width}px` }}>
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="overview"
        tier="gold"
        onSelect={() => {}}
      />
    </div>
  ));
}

function tokenPx(): number {
  const probe = document.createElement("div");
  probe.className = "size-icon";
  document.body.append(probe);
  const px = probe.getBoundingClientRect().width;
  probe.remove();
  return px;
}

afterEach(cleanup);

describe("module icons", () => {
  it("resolves the size token to a real box", () => {
    expect(tokenPx()).toBe(18);
  });

  it("draws every rail icon, the plan's included, at the token's size, not lucide's 24px default", () => {
    const { container } = mountAt(1200);
    const rail = container.querySelector("nav[aria-label='Wedding modules']")!;
    const icons = [...rail.querySelectorAll("svg")];
    expect(icons).toHaveLength(MODULE_NAV.length + 1);
    for (const icon of icons) {
      const box = icon.getBoundingClientRect();
      expect(box.width).toBe(18);
      expect(box.height).toBe(18);
    }
  });

  it("draws the bottom bar's icons at the same size on a phone", () => {
    mountAt(375);
    const bar = document.querySelector("nav[aria-label='Main modules']")!;
    const icons = [...bar.querySelectorAll("svg")];
    expect(icons).toHaveLength(5);
    for (const icon of icons) {
      const box = icon.getBoundingClientRect();
      expect(box.width).toBe(18);
      expect(box.height).toBe(18);
    }
  });
});
