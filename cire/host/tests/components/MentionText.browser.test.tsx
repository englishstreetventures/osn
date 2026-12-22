import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

import MentionText from "../../src/components/MentionText";
import { backdrop, over } from "../test-support/painted";

const NOTES = "Ask @[whost_ana] for the keys, then @[whost_ben] and @[whost_gone].";
const SEATS = new Map([
  ["whost_ana", { hostId: "whost_ana", displayName: "Ana Okafor" }],
  ["whost_ben", { hostId: "whost_ben", displayName: "Ben Okafor" }],
]);

const GROUNDS = [
  { on: "a plain row", class: "" },
  { on: "a coming-up row", class: "bg-gold/8" },
  { on: "a checklist row", class: "bg-surface/10" },
] as const;

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

describe("the reader's own mention, painted", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`reads at 4.5:1 on every row, heavier than its line and on a tint of its own — ${theme}`, async () => {
      await page.viewport(390, 400);
      document.documentElement.dataset.theme = theme;
      render(() => (
        <div style={{ padding: "16px" }}>
          {GROUNDS.map((ground) => (
            <div data-on={ground.on} class={ground.class}>
              <MentionText
                notes={NOTES}
                seatOf={(hostId) => SEATS.get(hostId)}
                viewerHostId="whost_ana"
              />
            </div>
          ))}
        </div>
      ));
      await document.fonts.ready;

      for (const { on } of GROUNDS) {
        const row = document.querySelector<HTMLElement>(`[data-on="${on}"]`)!;
        const line = row.querySelector("p")!;
        const own = row.querySelector("mark")!;
        const others = [...row.querySelectorAll<HTMLElement>("[data-mention]")].filter(
          (el) => el !== own,
        );
        expect(others).toHaveLength(2);
        for (const el of [line, own, ...others]) {
          const ground = backdrop(el);
          const measured = contrastRatio(over(getComputedStyle(el).color, ground), ground)!;
          expect(
            measured,
            `"${el.textContent}" on ${on} reads at ${measured.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
        }
        const weight = (el: Element) => Number(getComputedStyle(el).fontWeight);
        expect(weight(own), `the reader's own mention on ${on}`).toBeGreaterThan(weight(line));
        expect(backdrop(own), `its tint on ${on}`).not.toBe(backdrop(line));
        for (const other of others) expect(backdrop(other)).toBe(backdrop(line));
      }
      await page.screenshot({
        path: `__screenshots__/MentionText.browser.test.tsx/mentions-${theme}.png`,
      });
    });
  }
});
