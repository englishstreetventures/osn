import type { FrameId } from "@cire/invite-frames";
import { cleanup, render } from "@tools/solid-testing";
import type { Component } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import AtelierInviteHeader from "../../src/frames/atelier/InviteHeader";
import ClassicInviteHeader from "../../src/frames/classic/InviteHeader";
import GalaInviteHeader from "../../src/frames/gala/InviteHeader";
import type { InviteCustomisation } from "../../src/frames/types";
import { setBrowserText } from "../test-support/browser-text";
import { wearFrame } from "../test-support/frame-sheet";

type Header = Component<{ apiUrl: string; slug: string; initial?: InviteCustomisation | null }>;

const FRAMES: readonly (readonly [FrameId, Header])[] = [
  ["classic", ClassicInviteHeader],
  ["gala", GalaInviteHeader],
  ["atelier", AtelierInviteHeader],
];

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute("style");
  await setBrowserText(16);
});

function titleIn(InviteHeader: Header, theme: Partial<InviteCustomisation["theme"]>) {
  const initial: InviteCustomisation = {
    hero: { title: "Anita & Ben", subtitle: null, imageUrl: null },
    story: { eyebrow: null, heading: "How it began", body: null, imageUrl: null },
    heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
    theme: { headingFont: null, bodyFont: null, palette: null, tones: null, ...theme },
  };
  const { container } = render(() => (
    <InviteHeader apiUrl="https://api.test" slug="anita-and-ben" initial={initial} />
  ));
  return getComputedStyle(container.querySelector("section span.font-display")!);
}

describe.each(FRAMES)("the %s hero title at 320 px wide and 32 px text", (frame, InviteHeader) => {
  const open = async () => {
    wearFrame(frame);
    await page.viewport(320, 844);
    await setBrowserText(32);
    await expect.poll(() => getComputedStyle(document.documentElement).fontSize).toBe("32px");
  };

  it("is 15% of the screen's width, light and upright, where the couple chose nothing", async () => {
    await open();
    const title = titleIn(InviteHeader, {});
    expect(Number.parseFloat(title.fontSize)).toBeCloseTo(48, 1);
    expect(title.fontWeight).toBe("300");
    expect(title.fontStyle).toBe("normal");
  });

  it("takes the size, weight and slant the couple chose", async () => {
    await open();
    const title = titleIn(InviteHeader, {
      headingSize: "large",
      headingWeight: "bold",
      headingStyle: "italic",
    });
    await expect.poll(() => Number.parseFloat(title.fontSize)).toBeCloseTo(48 * 1.15, 1);
    expect(title.fontWeight).toBe("700");
    expect(title.fontStyle).toBe("italic");
  });
});
