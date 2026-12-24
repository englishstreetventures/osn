import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const UNBROKEN = "Sangeetandmehndi".repeat(8).slice(0, 119) + "…";

vi.mock("@shared/rp-auth/solid", async () => {
  const { ENQUIRY, SESSION, surfacesFetch } = await import("../test-support/dashboard");
  const authFetch: typeof surfacesFetch = async (input) => {
    const res = await surfacesFetch(input);
    if (!String(input).endsWith("/api/vendor/enquiries")) return res;
    const details = {
      events: [{ date: "2027-03-06", name: UNBROKEN }, { date: "2027-03-07" }],
      area: "Southern Highlands",
      guestCount: 140,
    };
    return new Response(
      JSON.stringify({
        enquiries: [
          { ...ENQUIRY, details },
          { ...ENQUIRY, id: "enq_plain" },
        ],
        nextCursor: null,
      }),
      { status: 200 },
    );
  };
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});

import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import { useFallbackFonts } from "../test-support/fonts";

const shot = (name: string) => `../../../../e2e-artifacts/cire-enquiry-details/vendor/${name}.png`;

afterEach(() => {
  cleanup();
  setThemePreference("system");
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

async function settle() {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
}

function overflowing(root: Element): string[] {
  return [root, ...root.querySelectorAll("*")]
    .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
    .filter(
      (el) => !el.closest(".sr-only, input, textarea") && getComputedStyle(el).display !== "inline",
    )
    .map((el) => `${el.tagName} ${el.scrollWidth} > ${el.clientWidth}`);
}

describe("a couple's details in the vendor portal", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const width of [320, 390, 768, 1024, 1280]) {
      it(`fit the inbox row and the enquiry with a long event name, ${width}px ${theme}`, async () => {
        await page.viewport(width, 1000);
        setThemePreference(theme);
        useFallbackFonts();
        history.replaceState(null, "", "/#/enquiries");
        render(() => (
          <div class="@container/frame">
            <VendorApp />
          </div>
        ));
        const [row, plain] = await screen.findAllByRole(
          "button",
          { name: /Harbour Wedding/ },
          { timeout: 5_000 },
        );
        await settle();
        const list = row!.closest("ul")!;
        expect(overflowing(list)).toEqual([]);
        expect(plain!.textContent).not.toContain("·");
        await page.screenshot({ path: shot(`inbox-${width}-${theme}`) });

        await userEvent.click(row!);
        const box = await screen.findByRole("region", { name: "From the couple" });
        await settle();
        expect(overflowing(box)).toEqual([]);
        expect(screen.getAllByRole("definition").map((el) => el.textContent)).toEqual([
          `${UNBROKEN} on Sat, 6 Mar 2027`,
          "Sun, 7 Mar 2027",
          "Southern Highlands",
          "About 140",
        ]);
        await page.screenshot({ path: shot(`thread-${width}-${theme}`) });
      });
    }
  }
});
