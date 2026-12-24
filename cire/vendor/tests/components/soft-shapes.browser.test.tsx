import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, dashboardFetch } = await import("../test-support/dashboard");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch: dashboardFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));

import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import { LISTING, ORGS } from "../test-support/dashboard";
import { useFallbackFonts } from "../test-support/fonts";

const VIEWPORTS = [
  { name: "390", width: 390, height: 844 },
  { name: "1440", width: 1440, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => `../../../../e2e-artifacts/cire-soft-shapes/vendor/${name}.png`;

const corner = (el: Element) => getComputedStyle(el).borderTopLeftRadius;

function expectPill(el: Element) {
  const radius = Number.parseFloat(corner(el));
  expect(radius).toBeGreaterThanOrEqual(el.getBoundingClientRect().height / 2);
  expect(radius).toBeGreaterThan(16);
}

async function renderDashboard() {
  useFallbackFonts();

  render(() => (
    <div class="@container/frame">
      <VendorApp />
    </div>
  ));

  const org = await screen.findByRole("button", { name: new RegExp(ORGS[0]!.name) });
  org.click();
  const save = await screen.findByRole("button", { name: "Save listing" }, { timeout: 5_000 });
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
  return save.closest("form")!;
}

afterEach(() => {
  cleanup();
  setThemePreference("system");
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

describe("the vendor dashboard's corners", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`draws buttons and chips as pills, fields at 14px, ${viewport.name}px ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        setThemePreference(theme);
        const form = await renderDashboard();
        expect(document.documentElement.dataset.theme).toBe(theme);

        expectPill(within(form).getByRole("button", { name: "Save listing" }));
        expectPill(screen.getByRole("button", { name: "← All organisations" }));

        const fields = [...form.querySelectorAll("input, select")].filter(
          (el) =>
            (el as HTMLInputElement).type !== "checkbox" && el.getBoundingClientRect().height > 0,
        );
        expect(fields.length).toBeGreaterThan(5);
        const off = fields
          .map((el) => ({
            name: (el as HTMLInputElement).labels?.[0]?.textContent?.trim() || el.id,
            height: Math.round(el.getBoundingClientRect().height * 100) / 100,
            corner: corner(el),
          }))
          .filter((f) => f.height !== 34 || f.corner !== "14px");
        expect(off).toEqual([]);
        expect(corner(within(form).getByDisplayValue(LISTING.description!))).toBe("14px");

        expect(corner(form.parentElement!)).toBe("16px");

        expectPill(screen.getByText(LISTING.listed));
        const boxes = within(form).getAllByRole("checkbox") as HTMLInputElement[];
        const drawn = boxes.map((b) => {
          const r = b.getBoundingClientRect();
          const s = getComputedStyle(b);
          return b.checked
            ? `${r.width}x${r.height} ${s.appearance}`
            : `${r.width}x${r.height} ${s.appearance} ${corner(b)}`;
        });
        expect(new Set(drawn)).toEqual(
          new Set(boxes.map((b) => (b.checked ? "13x13 auto" : "13x13 none 2px"))),
        );

        await page.viewport(viewport.width, document.documentElement.scrollHeight);
        await page.screenshot({ path: shot(`dashboard-${viewport.name}-${theme}`) });
      });
    }
  }
});
