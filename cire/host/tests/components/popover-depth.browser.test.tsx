import DietaryPresetsPopover from "@cire/ui/dietary-presets-popover";
import { cleanup, render as mount, screen } from "@tools/solid-testing";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-designs", () => ({
  DESIGNS: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_DESIGN_ID: "classic",
}));

import { bringCard, loaded, render, useGuestsStack } from "../test-support/guests-stack";

useGuestsStack("popover-depth", authFetch);

const THEMES = ["dark", "light"] as const;

const SM = { fontSize: "13.12px", lineHeight: "19.68px" };

function floating(): string {
  const probe = document.createElement("div");
  probe.style.boxShadow = "var(--elev-2)";
  document.body.append(probe);
  const shadow = getComputedStyle(probe).boxShadow;
  probe.remove();
  return shadow;
}

async function opened(): Promise<HTMLElement> {
  const panel = await vi.waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
    if (!el) throw new Error("no panel");
    return el;
  });
  await Promise.all(panel.getAnimations().map((a) => a.finished.catch(() => undefined)));
  return panel;
}

function measure(panel: HTMLElement) {
  const look = getComputedStyle(panel);
  const text = getComputedStyle(panel.firstElementChild!.firstElementChild!);
  const cast = look.boxShadow.replaceAll("rgba(0, 0, 0, 0) 0px 0px 0px 0px,", "").trim();
  return {
    fontSize: text.fontSize,
    lineHeight: text.lineHeight,
    overflowWrap: text.overflowWrap,
    cast,
    lip: /0px 1px 0px 0px inset/.test(cast),
  };
}

const depth = () => ({ ...SM, overflowWrap: "break-word", cast: floating(), lip: true });

describe("every portal popover casts the one floating depth", () => {
  for (const theme of THEMES) {
    it(`the RSVP dietary picker's panel, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      mount(() => <DietaryPresetsPopover value={[]} onChange={() => {}} />);
      await userEvent.click(await screen.findByRole("button"));
      expect(measure(await opened())).toEqual(depth());
      cleanup();
    });

    it(`the guest editor's cut-short event name, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 800);
      render({ module: "guests", sub: "edit" });
      await loaded("edit");
      const host = await bringCard(100, 0);
      const head = await vi.waitFor(() => {
        const found = host.querySelector<HTMLButtonElement>(
          "[data-head-strip] button[aria-label='Event: Sangeet night and welcome dinner']",
        );
        expect(found).not.toBeNull();
        return found!;
      });
      head.click();
      expect(measure(await opened())).toEqual(depth());
    });
  }
});
