import type { SessionFailureReason } from "@shared/rp-auth";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import SessionOutage from "../src/session-outage";

import "./test-support/tailwind.css";
import { backdropLayers, composite, inkRatio, ratio } from "./test-support/paint";

const RAMPS = ["dark", "light"] as const;
const REASONS = ["network", "server", "rate_limited"] as const;
const WIDTHS = Array.from({ length: 41 }, (_, i) => 220 + i * 5).concat(640, 1200);

const contrastTheme = (forcedColors: "active" | "none") =>
  (
    commands as unknown as {
      emulateMedia: (o: { forcedColors: "active" | "none" }) => Promise<void>;
    }
  ).emulateMedia({ forcedColors });

afterEach(async () => {
  await contrastTheme("none");
  cleanup();
});

const button = () => screen.getByRole("button");
const named = (name: string) => screen.queryByRole("button", { name });

function held() {
  let release!: () => void;
  const until = new Promise<undefined>((resolve) => {
    release = () => resolve(undefined);
  });
  return { until, release };
}

function page(
  ramp: (typeof RAMPS)[number],
  reason: SessionFailureReason,
  check: Promise<undefined>,
) {
  const { container } = render(() => (
    <div data-ramp={ramp === "light" ? "light" : undefined} class="bg-ui-ground text-ui-ink">
      <SessionOutage reason={reason} onRetry={() => check} />
    </div>
  ));
  return container.firstElementChild as HTMLElement;
}

const placeOf = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
};

const wordStart = () => {
  const word = document.createRange();
  word.selectNodeContents(button().firstElementChild!.firstElementChild!);
  return word.getBoundingClientRect().left;
};

function placesAtEachWidth(frame: HTMLElement) {
  return WIDTHS.map((width) => {
    frame.style.width = `${width}px`;
    const notice = button().parentElement!.parentElement!.parentElement!;
    expect(notice.scrollWidth).toBeLessThanOrEqual(notice.clientWidth);
    return { width, button: placeOf(button()), word: wordStart(), notice: placeOf(notice) };
  });
}

describe("SessionOutage in Chromium", () => {
  for (const reason of REASONS) {
    it(`keeps the button and the notice in place while it checks and after the same failure, ${reason}`, async () => {
      const check = held();
      const frame = page("dark", reason, check.until);
      const atRest = placesAtEachWidth(frame);

      fireEvent.click(button());
      expect(named("Checking…")).not.toBeNull();
      expect(placesAtEachWidth(frame)).toEqual(atRest);

      check.release();
      await waitFor(() => expect(named("Try again")).not.toBeNull());
      expect(placesAtEachWidth(frame)).toEqual(atRest);
    });

    for (const ramp of RAMPS) {
      it(`holds the words and the button at 4.5:1 at rest, hovered and while it checks, ${reason}, ${ramp}`, async () => {
        const frame = page(ramp, reason, new Promise(() => {}));
        frame.style.width = "640px";
        const words = screen.getByRole("alert").lastElementChild!;
        expect(inkRatio(words)).toBeGreaterThanOrEqual(4.5);
        expect(inkRatio(button())).toBeGreaterThanOrEqual(4.5);
        await userEvent.hover(button());
        expect(inkRatio(button())).toBeGreaterThanOrEqual(4.5);
        await userEvent.click(button());
        expect(named("Checking…")).not.toBeNull();
        expect(inkRatio(button())).toBeGreaterThanOrEqual(4.5);
        expect(getComputedStyle(button()).opacity).toBe("1");
      });
    }
  }

  for (const ramp of RAMPS) {
    it(`draws a 3:1 focus ring from the keyboard and keeps focus through the check, ${ramp}`, async () => {
      page(ramp, "network", new Promise(() => {}));
      await userEvent.keyboard("{Tab}");
      expect(document.activeElement).toBe(button());
      const style = getComputedStyle(button());
      expect(style.boxShadow).toMatch(/0px 0px 0px 2px/);
      const under = backdropLayers(button());
      const ring = composite([...under, style.getPropertyValue("--ui-focus")]);
      expect(ratio(ring, composite(under))).toBeGreaterThanOrEqual(3);
      await userEvent.keyboard("{Enter}");
      expect(named("Checking…")).not.toBeNull();
      expect(document.activeElement).toBe(button());
    });
  }

  it("rings and underlines the button in a contrast theme, at rest and while it checks", async () => {
    await contrastTheme("active");
    page("dark", "network", new Promise(() => {}));
    expect(getComputedStyle(button()).textDecorationLine).toBe("underline");
    expect(getComputedStyle(button()).outlineStyle).toBe("none");
    await userEvent.keyboard("{Tab}");
    const ring = () => {
      const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(button());
      return [outlineStyle, outlineWidth, outlineOffset];
    };
    expect(ring()).toEqual(["solid", "2px", "2px"]);
    expect(getComputedStyle(button()).outlineColor).not.toMatch(/, 0\)$|transparent/);
    await userEvent.keyboard("{Enter}");
    expect(named("Checking…")).not.toBeNull();
    expect(ring()).toEqual(["solid", "2px", "2px"]);
  });
});
