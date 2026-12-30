import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const { authFetchMock } = vi.hoisted(() => ({ authFetchMock: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: authFetchMock }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {} },
  toasts: () => [],
}));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import InviteBuilder from "../../../src/components/invite/InviteBuilder";
import { EMPTY_CUSTOMISATION, frames, rect } from "../../test-support/guests-stack";
import { resetViewCaches } from "../../test-support/view-caches";

const HERO = {
  title: "Rosa & Viktor",
  subtitle: null,
  imageUrl: "/api/organiser/weddings/wed_1/invite/image/hero?v=1",
  imageCrop: { x: 0.25, y: 0, w: 0.5, h: 1 },
  imageCropMobile: { x: 0, y: 0, w: 0.25, h: 1 },
};

afterEach(() => {
  cleanup();
  authFetchMock.mockReset();
  resetViewCaches();
});

const DESKTOP = "Invite preview, desktop";
const PHONE = "Invite preview, phone";

const figures = () => screen.queryAllByRole("figure", { name: /^Invite preview/ });
const names = () => figures().map((figure) => figure.getAttribute("aria-label"));
const figure = (name: string) => screen.getByRole("figure", { name });
const place = () => figures()[0]!.closest("aside")!;
const deviceSwitch = () => within(place()).queryByRole("group", { name: "Preview device" });
const cut = (name: string) =>
  figure(name).querySelector<HTMLElement>("div[style*='background-size']")!.style.backgroundSize;

async function open(height = 900) {
  await page.viewport(1920, height);
  authFetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ ...EMPTY_CUSTOMISATION, hero: HERO })),
  );
  render(() => (
    <div class="chrome-scope @container/frame">
      <InviteBuilder
        weddingId="wed_1"
        weddingSlug="rosa-and-viktor"
        weddingName="Rosa & Viktor"
        view="template"
        canEdit
        entitlements={[]}
      />
    </div>
  ));
  await screen.findByText("Save invite");
  await frames(4);
}

async function placeTo(px: number) {
  place().style.flex = "none";
  place().style.width = `${px}px`;
  await frames(6);
  expect(rect(place()).width).toBeCloseTo(px, 0);
}

describe("the invite's preview", () => {
  it.each([900, 420])("draws both devices from 680px, in a window %ipx high", async (height) => {
    await open(height);
    await placeTo(680);
    expect(names()).toEqual([DESKTOP, PHONE]);
    expect(deviceSwitch()).toBeNull();
    await placeTo(679);
    expect(names()).toEqual(["Invite preview"]);
    expect(deviceSwitch()).toBeVisible();
  });

  it.each([320, 384, 679, 680, 800, 1000])("holds what it draws inside %ipx", async (px) => {
    await open();
    await placeTo(px);
    const { left, right } = rect(place());
    for (const drawn of figures()) {
      expect(rect(drawn).left).toBeGreaterThanOrEqual(left - 0.5);
      expect(rect(drawn).right).toBeLessThanOrEqual(right + 0.5);
    }
    if (px < 680) return;
    expect(rect(figure(PHONE)).left).toBeGreaterThan(rect(figure(DESKTOP)).right);
    expect(rect(figure(DESKTOP)).width).toBeGreaterThan(rect(figure(PHONE)).width);
  });

  it.each([384, 679, 680, 800, 1000])("shrinks no type to fit %ipx", async (px) => {
    await open();
    await placeTo(px);
    const desktop = figures()[0]!;
    const ownPx = rect(desktop).width / Number(getComputedStyle(desktop).zoom);
    expect(ownPx).toBeGreaterThanOrEqual(380);
  });

  it("cuts each device's picture its own way", async () => {
    await open();
    await placeTo(800);
    expect(cut(DESKTOP)).toContain("200%");
    expect(cut(PHONE)).toContain("400%");
  });

  it("comes back to the device last chosen when there is room for one", async () => {
    await open();
    await placeTo(500);
    await userEvent.click(within(place()).getByRole("button", { name: "Phone" }));
    expect(cut("Invite preview")).toContain("400%");
    await placeTo(800);
    expect(names()).toEqual([DESKTOP, PHONE]);
    await placeTo(500);
    expect(within(place()).getByRole("button", { name: "Phone" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(cut("Invite preview")).toContain("400%");
  });
});
