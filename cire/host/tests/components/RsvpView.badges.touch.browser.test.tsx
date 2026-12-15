import { cleanup, render } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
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

import RsvpView from "../../src/components/RsvpView";
import { eventPayload, guestList } from "../test-support/rsvp-guests";

const PAYLOAD = { events: [eventPayload("evt_ceremony", "Ceremony", guestList(30), 0)] };

async function touch(el: Element, hold = 0) {
  const box = el.getBoundingClientRect();
  const at = { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  vi.advanceTimersByTime(hold);
  flush();
  const during = document.querySelector('[role="tooltip"]');
  await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  return during;
}

afterEach(() => {
  cleanup();
  authFetch.mockReset();
});

describe("the RSVP table's badges on a touch screen", () => {
  it("opens no explanation for a tap on a badge, nor while a finger rests on it", async () => {
    await page.viewport(1280, 800);
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try {
      authFetch.mockResolvedValue(
        new Response(JSON.stringify(PAYLOAD), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      render(() => <RsvpView weddingId="wed_1" />);
      const badge = await vi.waitFor(() => {
        const found = document.querySelector<HTMLButtonElement>("tbody [data-meta] button");
        if (!found) throw new Error("no badge drawn");
        return found;
      });
      const taps: string[] = [];
      badge.addEventListener("pointerdown", (event) => taps.push(event.pointerType));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      expect(await touch(badge)).toBeNull();
      vi.advanceTimersByTime(1000);
      flush();
      expect(taps).toEqual(["touch"]);
      expect(document.activeElement).toBe(badge);
      expect(document.querySelector('[role="tooltip"]')).toBeNull();
      expect(await touch(badge, 1000)).toBeNull();
    } finally {
      vi.useRealTimers();
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});
