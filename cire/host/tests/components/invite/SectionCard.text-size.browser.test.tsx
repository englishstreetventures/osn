import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../../src/styles/global.css";

import { SectionCard } from "../../../src/components/invite/fields";
import ImageField from "../../../src/components/invite/ImageField";
import { setBrowserText } from "../../test-support/browser-text";
import { lettersOf, lettersShown, pastTheScreen } from "../../test-support/cut-text";
import { useFallbackFonts } from "../../test-support/fonts";

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute("style");
  await setBrowserText(16);
});

const saved = async () => "saved" as const;

describe("an invite builder section on a phone, at the reader's text size", () => {
  it.each([390, 320].flatMap((width) => [16, 20, 24, 32].map((text) => ({ width, text }))))(
    "at $width px wide and $text px text, the card holds a picture's buttons and badge inside its column",
    async ({ width, text }) => {
      await page.viewport(width, 800);
      await setBrowserText(text);
      useFallbackFonts();
      render(() => (
        <div class="@container/frame">
          <div data-testid="column" class="page-frame flex flex-col">
            <SectionCard id="hero" legend="Hero">
              <ImageField
                label="Hero image"
                slot="hero"
                url="data:image/gif;base64,R0lGODlhAQABAAAAACw="
                crop={null}
                cropMobile={null}
                onSelect={() => {}}
                onRemove={() => {}}
                onSaveCrop={saved}
                onSaveCropMobile={saved}
              />
            </SectionCard>
          </div>
        </div>
      ));
      const column = screen.getByTestId("column");
      const inner =
        column.getBoundingClientRect().right - parseFloat(getComputedStyle(column).paddingRight);
      const card = screen.getByRole("group", { name: "Hero" }).getBoundingClientRect();
      expect(card.right).toBeLessThanOrEqual(inner + 0.5);
      const buttons = screen.getAllByRole("button");
      expect(buttons.length).toBeGreaterThan(2);
      const past = buttons.filter((el) => el.getBoundingClientRect().right > card.right);
      expect(past.map((el) => el.textContent)).toEqual([]);
      const badges = screen
        .getAllByText("Applies immediately")
        .filter((el) => el.checkVisibility());
      expect(badges).toHaveLength(1);
      const badge = badges[0]!;
      expect(badge.getBoundingClientRect().right).toBeLessThanOrEqual(card.right);
      expect(lettersShown(badge)).toBe(lettersOf("Applies immediately"));
      expect(pastTheScreen(document)).toEqual([]);
    },
  );
});
