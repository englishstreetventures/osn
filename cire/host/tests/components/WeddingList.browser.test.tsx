import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
}));

import WeddingList from "../../src/components/WeddingList";
import type { DeletedWeddingSummary, WeddingSummary } from "../../src/lib/wedding-summary";

const LONG_NAME =
  "Alexandria Konstantinopoulou and Bartholomew Featherstonehaugh-Cholmondeley at Wollombi";

const WEDDINGS: WeddingSummary[] = [
  {
    id: "wed_long",
    slug: "alexandria-bartholomew",
    displayName: LONG_NAME,
    role: "owner",
    tier: "ivory",
    entitlements: [],
    guestCap: 100,
  },
  {
    id: "wed_short",
    slug: "cara-dan",
    displayName: "Cara & Dan",
    role: "owner",
    tier: "ivory",
    entitlements: [],
    guestCap: 100,
  },
];

const DELETED: DeletedWeddingSummary[] = [
  {
    id: "wed_gone",
    slug: "eve-finn",
    displayName: "Eve & Finn",
    deletedAt: "2026-10-27T00:00:00.000Z",
    restoreUntil: "2026-11-03T00:00:00.000Z",
  },
];

afterEach(() => {
  cleanup();
});

describe("the wedding list at a phone's width", () => {
  it("wraps a long wedding name inside its tile", async () => {
    await page.viewport(390, 844);
    render(() => <WeddingList weddings={WEDDINGS} onSelect={() => {}} onPlan={() => {}} />);
    const name = screen.getByText(LONG_NAME);
    const tile = name.closest("button")!;
    expect(tile.scrollWidth).toBeLessThanOrEqual(tile.clientWidth);
    const line = Number.parseFloat(getComputedStyle(name).lineHeight);
    expect(name.getBoundingClientRect().height).toBeGreaterThan(line * 1.5);
  });

  it("lays a deleted wedding's name and Restore side by side on the card's small step", async () => {
    await page.viewport(390, 844);
    render(() => (
      <WeddingList weddings={WEDDINGS} deleted={DELETED} onSelect={() => {}} onPlan={() => {}} />
    ));
    const row = screen.getByText("Eve & Finn").closest("li")!;
    const style = getComputedStyle(row);
    expect(style.flexDirection).toBe("row");
    expect(style.paddingTop).toBe("16px");
    expect(style.borderTopLeftRadius).toBe("16px");
    expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });
});

describe("a wedding tile's hover", () => {
  it("moves the rule, the ink and the arrow on --dur-fast with --ease-out", async () => {
    await page.viewport(1280, 900);
    render(() => <WeddingList weddings={WEDDINGS} onSelect={() => {}} onPlan={() => {}} />);
    const tile = screen.getByRole("button", { name: new RegExp(WEDDINGS[1]!.displayName) });
    const resolved = (
      property: "transitionDuration" | "transitionTimingFunction",
      token: string,
    ) => {
      const probe = document.createElement("div");
      probe.style[property] = `var(${token})`;
      document.body.append(probe);
      const value = getComputedStyle(probe)[property];
      probe.remove();
      return value;
    };
    const rule = tile.querySelector<HTMLElement>('span[aria-hidden="true"]')!;
    const ink = within(tile).getByText("Open dashboard");
    const arrow = within(tile).getByText("→");
    expect(rule).not.toBe(arrow);
    const clocks = [rule, ink, arrow].map((part) => {
      const style = getComputedStyle(part);
      return [style.transitionDuration, style.transitionTimingFunction];
    });
    const hover = [
      resolved("transitionDuration", "--dur-fast"),
      resolved("transitionTimingFunction", "--ease-out"),
    ];
    expect(clocks).toEqual([hover, hover, hover]);
  });
});

describe("the empty slot", () => {
  it("is a dashed 14px tile in the grid, the size of a wedding's tile", async () => {
    await page.viewport(1280, 900);
    render(() => <WeddingList weddings={WEDDINGS} onSelect={() => {}} onPlan={() => {}} />);
    const slot = screen.getByRole("button", { name: "Plan another wedding" });
    const tile = screen.getByRole("button", { name: new RegExp(WEDDINGS[0]!.displayName) });
    const style = getComputedStyle(slot);
    expect([style.borderTopStyle, style.borderTopLeftRadius]).toEqual(["dashed", "14px"]);
    const [a, b] = [slot.getBoundingClientRect(), tile.getBoundingClientRect()];
    expect([Math.round(a.width), Math.round(a.height), Math.round(a.top)]).toEqual([
      Math.round(b.width),
      Math.round(b.height),
      Math.round(b.top),
    ]);
  });

  it("counts only the weddings in its list, the empty slot outside it", async () => {
    await page.viewport(1280, 900);
    render(() => <WeddingList weddings={WEDDINGS} onSelect={() => {}} onPlan={() => {}} />);
    const list = page.getByRole("list");
    expect(list.getByRole("listitem").elements()).toHaveLength(WEDDINGS.length);
    expect(
      list.element().contains(screen.getByRole("button", { name: "Plan another wedding" })),
    ).toBe(false);
  });
});
