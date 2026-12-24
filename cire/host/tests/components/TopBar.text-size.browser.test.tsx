import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: vi.fn() }) }));

import type { WeddingSummary } from "../../src/components/CreateWeddingForm";
import { SectionCard } from "../../src/components/invite/fields";
import TopBar from "../../src/components/TopBar";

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
  entitlements: [],
  guestCap: 100,
};

const PHONE = 390;

const setBrowserText = async (px: number) => {
  await cdp().send("Page.setFontSizes", { fontSizes: { standard: px } });
  await expect.poll(() => getComputedStyle(document.documentElement).fontSize).toBe(`${px}px`);
};

afterEach(async () => {
  cleanup();
  await setBrowserText(16);
});

describe("on a 390 px phone, at the reader's text size", () => {
  it.each([16, 20, 32])("the top bar keeps every control on the screen at %i px", async (text) => {
    await page.viewport(PHONE, 800);
    await setBrowserText(text);
    render(() => (
      <div class="@container/frame">
        <TopBar
          session={SESSION}
          wedding={RUTH}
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
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(5);
    for (const button of buttons) {
      const box = button.getBoundingClientRect();
      const name = button.getAttribute("aria-label") ?? button.textContent;
      expect(box.left, `${name} starts on the screen`).toBeGreaterThanOrEqual(0);
      expect(box.right, `${name} ends on the screen`).toBeLessThanOrEqual(PHONE);
    }
  });

  it.each([20, 32])("a section card is as wide as its column at %i px", async (text) => {
    await page.viewport(PHONE, 800);
    await setBrowserText(text);
    render(() => (
      <div class="@container/frame">
        <div data-testid="column" class="flex w-65 flex-col">
          <SectionCard id="hero" legend="Hero">
            <div style={{ width: "100%", overflow: "hidden" }}>
              <div style={{ width: "20rem" }}>Live preview</div>
            </div>
          </SectionCard>
        </div>
      </div>
    ));
    const column = screen.getByTestId("column").getBoundingClientRect();
    const card = screen.getByRole("group", { name: "Hero" }).getBoundingClientRect();
    expect(card.right).toBeLessThanOrEqual(column.right);
  });
});
