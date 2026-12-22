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

import { GUESTS_300 } from "../test-support/guests-300";
import {
  expectPass,
  FULL,
  loaded,
  onTop,
  rect,
  render,
  SIZES,
  useGuestsStack,
  whenStill,
} from "../test-support/guests-stack";

useGuestsStack("no-events", authFetch);

const listed = GUESTS_300.filter((g) => !g.plusOneOf);
const NONE = [listed[1]!, listed[400]!].map((g) => g.guestId);
const guests = GUESTS_300.map((g) =>
  NONE.includes(g.guestId) ? Object.assign({}, g, { events: [] }) : g,
);

const counter = () => page.getByRole("button", { name: /with no event/ });
const marks = () => [...document.querySelectorAll<HTMLElement>("[data-no-event]")];

describe("a guest invited to no event, among 300 households", () => {
  for (const [width, height] of SIZES) {
    it(`at ${width}: the count goes to the next one, its mark and its first box on screen`, async () => {
      await page.viewport(width, height);
      render({ module: "guests", sub: "edit" }, { ...FULL, guests });
      await loaded("edit");
      await expect.element(counter()).toHaveAccessibleName("2 with no event, go to the next one");
      const add = page.getByRole("button", { name: "Add household" }).element();
      const middle = (el: Element) => rect(el).top + rect(el).height / 2;
      expectPass(
        `no event ${width}: the count shares the view bar's one row, whole`,
        Math.abs(middle(counter().element()) - middle(add)) <= 1 &&
          rect(counter().element()).right <= rect(add).left &&
          rect(counter().element()).left >= 0,
        `${rect(counter().element()).left}–${rect(counter().element()).right}, add ${rect(add).left}`,
      );

      for (const turn of [1, 2]) {
        await userEvent.click(counter());
        await vi.waitFor(() =>
          expect(document.activeElement?.closest("[data-guest-key]")).toBeTruthy(),
        );
        await whenStill();
        expect(document.activeElement!.matches(":focus-visible")).toBe(true);
        const row = document.activeElement!.closest("tr")!;
        const mark = marks().find((m) => m.dataset.noEvent === row.dataset.guestKey)!;
        const shown = mark.querySelector<HTMLElement>("[data-status-label]")!;
        for (const [what, el] of [
          ["box", document.activeElement!],
          ["mark", shown],
        ] as const) {
          const box = rect(el);
          expectPass(
            `no event ${width}, turn ${turn}: the ${what} is on screen`,
            box.left >= 0 && box.right <= innerWidth && onTop(el as HTMLElement),
            `${box.left}–${box.right}, ${box.top}–${box.bottom}`,
          );
        }
        const says = mark.textContent!.replace(/\s+/g, " ").trim();
        const who = listed.find((g) => g.guestId === NONE[turn - 1])!;
        expect(says).toBe(
          width === 390 ? `No event· ${who.firstName} ${who.lastName}` : "No event",
        );
      }

      const sentence = () =>
        [...document.querySelectorAll("p")]
          .map((p) => p.textContent)
          .filter((words) => /invited to (no|an) event\.$/.test(words ?? ""));
      const phone = (words: string) => (width === 390 ? [words] : []);
      expect(sentence()).toEqual(phone("2 guests are invited to no event."));
      await userEvent.click(document.activeElement!);
      await vi.waitFor(() => expect(sentence()).toEqual(phone("1 guest is invited to no event.")));
      await userEvent.click(counter());
      await vi.waitFor(() =>
        expect(document.activeElement?.closest("tr")?.dataset.guestKey).toBe(
          marks()[0]?.dataset.noEvent,
        ),
      );
      await whenStill();
      await userEvent.click(document.activeElement!);
      await vi.waitFor(() => expect(counter().query()).toBeNull());
      expect(sentence()).toEqual(phone("Every guest is invited to an event."));
    });
  }
});
