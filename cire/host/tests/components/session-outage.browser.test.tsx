import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import OrganiserApp from "../../src/components/OrganiserApp";
import { setThemePreference } from "../../src/lib/preferences";

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 1280, height: 800 },
] as const;
const THEMES = ["light", "dark"] as const;
const OUTAGES = {
  network: () => Promise.reject(new TypeError("Failed to fetch")),
  server: async () => new Response(null, { status: 503 }),
  rate_limited: async () => new Response(null, { status: 429 }),
} as const satisfies Record<string, () => Promise<Response>>;

const SHOTS = "../../../../e2e-artifacts/cire-session-outage/host";

const probe = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", probe);
  document.documentElement.style.setProperty(
    "--font-ui",
    'system-ui, -apple-system, "Segoe UI", sans-serif',
  );
});

afterEach(() => {
  cleanup();
  probe.mockReset();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("style");
});

const button = () => screen.getByRole("button");
const noticeOf = (action: HTMLElement) => action.closest("main")!.firstElementChild!;

const placeOf = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
};

function insideThePage(): void {
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  const notice = placeOf(noticeOf(button()));
  expect(notice.left).toBeGreaterThan(0);
  expect(notice.left + notice.width).toBeLessThan(root.clientWidth);
}

describe("the portal when its session cannot be read", () => {
  for (const { width, height } of VIEWPORTS) {
    for (const theme of THEMES) {
      for (const [reason, answer] of Object.entries(OUTAGES)) {
        it(`draws the outage and holds it still through a check, ${reason}, ${width}px, ${theme}`, async () => {
          await page.viewport(width, height);
          setThemePreference(theme);
          probe.mockImplementation(answer);
          render(() => (
            <div class="@container/frame">
              <OrganiserApp />
            </div>
          ));
          const shot = (state: string) =>
            page.screenshot({ path: `${SHOTS}/${reason}-${state}-${width}-${theme}.png` });

          const action = await screen.findByRole("button", { name: "Try again" });
          expect(document.documentElement.dataset.theme).toBe(theme);
          insideThePage();
          const atRest = { button: placeOf(action), notice: placeOf(noticeOf(action)) };
          await shot("rest");

          await userEvent.hover(action);
          await shot("hover");
          await userEvent.unhover(action);
          await userEvent.keyboard("{Tab}");
          expect(document.activeElement).toBe(action);
          await shot("focus");

          let release!: () => void;
          const held = new Promise<void>((resolve) => {
            release = resolve;
          });
          probe.mockImplementationOnce(() => held.then(answer));
          await userEvent.keyboard("{Enter}");
          expect(screen.getByRole("button", { name: "Checking…" })).toBe(action);
          insideThePage();
          expect({ button: placeOf(action), notice: placeOf(noticeOf(action)) }).toEqual(atRest);
          await shot("checking");

          release();
          expect(await screen.findByRole("button", { name: "Try again" })).toBe(action);
          expect({ button: placeOf(action), notice: placeOf(noticeOf(action)) }).toEqual(atRest);
          expect(document.activeElement).toBe(action);
        });
      }
    }
  }
});
