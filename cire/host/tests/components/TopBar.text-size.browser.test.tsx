import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: vi.fn() }) }));

import TopBar from "../../src/components/TopBar";
import type { WeddingSummary } from "../../src/lib/wedding-summary";
import { setBrowserText } from "../test-support/browser-text";
import { lettersOf, lettersShown, pastTheScreen } from "../test-support/cut-text";
import { useFallbackFonts } from "../test-support/fonts";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";

const SESSION = {
  osnProfileId: "usr_1",
  email: "alex@example.com",
  handle: "alex",
  displayName: "Alex Host",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

const wedding = (displayName: string): WeddingSummary => ({
  id: "wed_1",
  slug: "a-wedding",
  displayName,
  role: "owner",
  tier: "ivory",
  entitlements: [],
  guestCap: 100,
});

const SHORT = wedding("Rosa & Viktor");
const LONG = wedding("Rosamund & Viktor Ashworth-Beaumont");
const SEARCH = "Search and jump to";
const WORDMARK = "Cire — all weddings";
const PREVIEW = /Preview/;
const ACCOUNT = "Account menu";

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute("style");
  await setBrowserText(16);
});

async function mount(width: number, text: number, current: WeddingSummary | null) {
  await page.viewport(width, 800);
  await setBrowserText(text);
  useFallbackFonts();
  usePhoneScrollbar();
  render(() => (
    <div class="@container/frame">
      <TopBar
        session={SESSION}
        wedding={current}
        weddings={[SHORT, LONG]}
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
  await document.fonts.ready;
}

const drawn = (name: string | RegExp) =>
  screen.queryAllByRole("button", { name }).some((el) => el.checkVisibility());
const switcher = () => screen.getByRole("button", { name: /switch wedding/ });
const nameOf = () => switcher().querySelector("span")!;

function overlaps(): string[] {
  const boxes = screen
    .getAllByRole("button")
    .map(
      (el) =>
        [el.getAttribute("aria-label") ?? el.textContent, el.getBoundingClientRect()] as const,
    )
    .filter(([, box]) => box.width > 0)
    .toSorted(([, a], [, b]) => a.left - b.left);
  return boxes.flatMap(([name, box], i) => {
    const next = boxes[i + 1];
    return next && box.right > next[1].left + 0.5 ? [`${name} over ${next[0]}`] : [];
  });
}

const EVERY = [390, 320].flatMap((width) =>
  [16, 20, 24, 32].map((text) => ({ width, text, rem: width / text })),
);

describe("the top bar on a phone, at the reader's text size", () => {
  it.each(EVERY)(
    "at $width px wide and $text px text, each control is on the screen and clear of the next",
    async ({ width, text, rem }) => {
      await mount(width, text, SHORT);
      expect(pastTheScreen(document)).toEqual([]);
      expect(overlaps()).toEqual([]);
      expect(drawn(ACCOUNT)).toBe(true);
      expect(drawn(PREVIEW)).toBe(true);
      expect(drawn(SEARCH), "Search gives its room to the name under 20rem").toBe(rem >= 20);
      expect(drawn(WORDMARK), "the wordmark gives its room to the name under 12rem").toBe(
        rem >= 12,
      );
    },
  );

  it.each(EVERY.filter(({ rem }) => rem < 20))(
    "at $width px wide and $text px text, the wedding's name is readable",
    async ({ width, text }) => {
      await mount(width, text, SHORT);
      expect(lettersShown(nameOf())).toBe(lettersOf(SHORT.displayName));
      cleanup();
      await mount(width, text, LONG);
      expect(lettersShown(nameOf()).length).toBeGreaterThanOrEqual(8);
      const bar = document.querySelector("header")!.getBoundingClientRect();
      const name = nameOf().getBoundingClientRect();
      expect(name.top).toBeGreaterThanOrEqual(bar.top);
      expect(name.bottom).toBeLessThanOrEqual(bar.bottom);
    },
  );

  it("names the open wedding in the switcher's accessible name", async () => {
    await mount(390, 16, LONG);
    expect(switcher().getAttribute("aria-label")).toBe(`${LONG.displayName}, switch wedding`);
  });

  it("keeps Search in the bar where no wedding is open to preview", async () => {
    await mount(390, 32, null);
    expect(drawn(SEARCH)).toBe(true);
    expect(pastTheScreen(document)).toEqual([]);
    expect(overlaps()).toEqual([]);
  });
});
