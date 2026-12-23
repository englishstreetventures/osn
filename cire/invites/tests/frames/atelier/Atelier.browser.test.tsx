import { cleanup, render } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { noteClaimed } from "../../../src/components/claim-session";
import { applyPaletteToRoot } from "../../../src/components/invite-theme";
import type { ClaimResult } from "../../../src/components/types";
import AtelierInviteHeader from "../../../src/frames/atelier/InviteHeader";
import AtelierInvitePage from "../../../src/frames/atelier/InvitePage";
import type { InviteCustomisation } from "../../../src/frames/types";
import { withSession } from "../../test-support/claim-fetch";
import { wearFrame } from "../../test-support/frame-sheet";

const SHOTS = "../../../../../e2e-artifacts/cire-invites/atelier";

const CLAIM: ClaimResult = {
  publicId: "ADA-KIT-2026",
  familyName: "Okafor",
  members: [
    {
      guestId: "g-1",
      firstName: "Amara",
      lastName: "Okafor",
      nickname: null,
      eventIds: ["evt-1", "evt-2"],
    },
    {
      guestId: "g-2",
      firstName: "Sam",
      lastName: "Okafor",
      nickname: null,
      eventIds: ["evt-1", "evt-2"],
    },
  ],
  events: [
    {
      id: "evt-1",
      name: "Garden Ceremony",
      description: "Beneath the stone colonnade at sunset, followed by champagne on the terrace.",
      startAt: "2026-11-25T16:00:00+11:00",
      endAt: "2026-11-25T17:30:00+11:00",
      timezone: "Australia/Sydney",
      address: "Villa Rose, 14 Harbour View Road",
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
      imageUrl: null,
    },
    {
      id: "evt-2",
      name: "Evening Reception",
      description: "Candlelit dinner, toasts, and late-night dancing in the conservatory.",
      startAt: "2026-11-25T18:30:00+11:00",
      endAt: "2026-11-25T23:30:00+11:00",
      timezone: "Australia/Sydney",
      address: "The Conservatory, 14 Harbour View Road",
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 1,
      imageUrl: null,
    },
  ],
  rsvps: [],
  faq: {
    visible: true,
    entries: [
      { question: "What should I wear?", answer: "Black tie optional." },
      { question: "Is parking available?", answer: "Valet parking at the gate." },
    ],
  },
};

function customisation(preset: "evergreen" | "fog"): InviteCustomisation {
  return {
    hero: {
      title: "Ada & Kit",
      subtitle: "25 November 2026 · Sydney",
      imageUrl: null,
    },
    story: {
      eyebrow: "Our Story",
      heading: "Ten years in the making",
      body: "We met in a queue for terrible coffee, argued about the coffee, and have been arguing happily ever since. Three cities and one very opinionated cat later, we would love you with us for the week we make it official.",
      imageUrl: null,
    },
    details: { eyebrow: "Celebrate With Us", heading: "The Weekend" },
    welcome: { message: "We are so glad you are here. Only your invited events are shown below." },
    heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
    theme: {
      headingFont: "cormorant",
      bodyFont: "lato",
      palettePreset: preset,
      palette: {},
      tones: { hero: "ground", story: "card", welcome: "raised", details: "card" },
    },
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("style");
});

describe("atelier frame rendered layout", () => {
  beforeAll(async () => {
    wearFrame("atelier");
    await import("../../../src/frames/atelier/FaqSection");
  });
  for (const preset of ["evergreen", "fog"] as const) {
    for (const [label, width, height] of [
      ["phone", 390, 844],
      ["desktop", 1440, 900],
    ] as const) {
      it(`renders ${preset} at ${label} (${width}x${height}) with no horizontal overflow and arched hero`, async () => {
        await page.viewport(width, height);
        const invite = customisation(preset);
        applyPaletteToRoot(invite.theme);
        noteClaimed();
        vi.stubGlobal(
          "fetch",
          withSession(CLAIM, async () => new Response("{}", { status: 404 })),
        );

        const { container } = render(() => (
          <>
            <AtelierInviteHeader apiUrl="https://api.test" slug="ada-and-kit" initial={invite} />
            <AtelierInvitePage
              apiUrl="https://api.test"
              slug="ada-and-kit"
              theme={invite.theme}
              details={invite.details ?? null}
              welcomeMessage={invite.welcome?.message ?? null}
            />
          </>
        ));
        await document.fonts.ready;
        await vi.waitFor(() => {
          expect(container.querySelector("[data-invite-faq]")).not.toBeNull();
        });

        const arch = container.querySelector("[data-atelier-arch]") as HTMLElement;
        expect(arch).not.toBeNull();
        expect(arch.getBoundingClientRect().width).toBeGreaterThan(200);
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

        const hero = container.querySelector("[data-edge-hero]") as HTMLElement;
        await page.screenshot({
          element: hero,
          path: `${SHOTS}/hero-${preset}-${label}.png`,
        });
        const events = container.querySelector("[data-testid='events-column']") as HTMLElement;
        await page.screenshot({
          element: events.parentElement as HTMLElement,
          path: `${SHOTS}/events-${preset}-${label}.png`,
        });
        const welcome = container.querySelector("section:nth-of-type(3)") as HTMLElement;
        await page.screenshot({
          element: welcome,
          path: `${SHOTS}/welcome-${preset}-${label}.png`,
        });
      });
    }
  }
});
