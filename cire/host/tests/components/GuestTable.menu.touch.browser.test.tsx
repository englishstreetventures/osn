import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
}));

import GuestTable from "../../src/components/GuestTable";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

const SHARMA = {
  guestId: "g_ada",
  familyId: "fam_a",
  publicId: "SHARMA-WIDGET-AB3K9",
  familyName: "Sharma",
  firstName: "Ada",
  lastName: "Sharma",
  nickname: null,
  events: [],
  plusOneAllowed: false,
  plusOneOf: null,
  codeSharedAt: null,
  firstOpenedAt: null,
  deactivatedAt: null,
};

const writes: string[] = [];

const aFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function tap(el: Element) {
  const box = el.getBoundingClientRect();
  const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

beforeEach(async () => {
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
});

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  writes.length = 0;
  __resetGuestsCache();
  __resetEventsCache();
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
});

describe("a household's narrow menu on touch", () => {
  it("leaves focus on the search box a tap outside the open menu focused", async () => {
    await page.viewport(390, 844);
    expect(matchMedia("(pointer: coarse)").matches).toBe(true);
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (init?.method && init.method !== "GET") writes.push(url);
      if (url.endsWith("/guests")) return json([SHARMA]);
      if (url.endsWith("/events")) return json([]);
      return json({ inviteMessage: null });
    });
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        canEdit
        compact
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam"
      />
    ));
    const actions = await screen.findByRole("button", { name: "Actions for Sharma" });
    await tap(actions);
    await screen.findByRole("menu", { name: "Actions for Sharma" });
    await aFrame();

    const search = screen.getByRole("searchbox", { name: "Search guests" });
    await tap(search);
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await aFrame();
    await aFrame();
    expect(document.activeElement).toBe(search);
    expect(writes).toEqual([]);
  });
});
