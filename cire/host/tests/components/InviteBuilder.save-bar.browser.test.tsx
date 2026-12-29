import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetchMock } = vi.hoisted(() => ({ authFetchMock: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: authFetchMock }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    apiUrl: (path: string) => `https://api.test${path}`,
    isAuthExpired: () => false,
    redirectToLogin: () => {},
  };
});
vi.mock("@cire/invite-frames", () => ({
  FRAMES: [
    { id: "classic", name: "Classic", tier: "free" },
    { id: "gala", name: "Gala", tier: "free" },
    { id: "atelier", name: "Atelier", tier: "free" },
    { id: "modern", name: "Modern", tier: "free" },
    { id: "rustic", name: "Rustic", tier: "free" },
    { id: "coastal", name: "Coastal", tier: "free" },
  ],
  DEFAULT_FRAME_ID: "classic",
}));

import InviteBuilder from "../../src/components/invite/InviteBuilder";
import { setBrowserText } from "../test-support/browser-text";

const SHOTS = "../../../../e2e-artifacts/cire-host/invite-builder-save-bar";

const CUSTOMISATION = {
  frameId: "classic",
  hero: { title: null, subtitle: null, imageUrl: null },
  story: { eyebrow: null, heading: null, body: null, imageUrl: null },
  heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
  theme: {
    headingFont: null,
    bodyFont: null,
    palettePreset: null,
    palette: { ground: null, card: null, ink: null, gilt: null, bloom: null },
    tones: { hero: null, story: null, details: null, welcome: null },
  },
};

const settle = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const bar = () => screen.getByRole("button", { name: /Save invite|Saving/ }).closest(".sticky")!;

const lastControl = () => screen.getAllByRole("link", { name: /^Preview live/ }).at(-1)!;

function paintedRatio(element: Element): number {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  const layers: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") layers.push(bg);
  }
  for (const layer of layers.toReversed()) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [br, bg, bb] = ctx.getImageData(0, 0, 1, 1).data;
  ctx.fillStyle = getComputedStyle(element).color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return contrastRatio(`rgb(${r}, ${g}, ${b})`, `rgb(${br}, ${bg}, ${bb})`)!;
}

beforeEach(async () => {
  await page.viewport(1000, 520);
  authFetchMock.mockResolvedValueOnce(json(CUSTOMISATION));
});

afterEach(async () => {
  cleanup();
  authFetchMock.mockReset();
  window.scrollTo(0, 0);
  await commands.emulateMedia({ colorScheme: "no-preference" });
});

async function mount() {
  render(() => (
    <InviteBuilder
      weddingId="wed_1"
      weddingSlug="anita-ben"
      weddingName="Anita & Ben"
      view="template"
      canEdit
      entitlements={[]}
    />
  ));
  await waitFor(() => screen.getByText("Save invite"));
  await settle();
}

const previewBox = () =>
  screen.getAllByRole("figure", { name: /^Invite preview/ })[0]!.closest("aside")!
    .firstElementChild!;

async function expectClearOfBar(control: HTMLElement, what: string) {
  window.scrollTo(0, 0);
  await settle();
  (document.activeElement as HTMLElement | null)?.blur();
  control.focus();
  await settle();
  const barBox = bar().getBoundingClientRect();
  const margin = parseFloat(getComputedStyle(control).scrollMarginBottom);
  expect(margin, `${what}: scroll-margin-bottom`).toBeCloseTo(barBox.height + 8, 1);
  expect(control.getBoundingClientRect().bottom, `${what}: control bottom`).toBeLessThanOrEqual(
    barBox.top + 0.5,
  );
}

describe("InviteBuilder save bar, as laid out", () => {
  it("leaves the whole preview in sight once it is stuck beside the form", async () => {
    await mount();
    const last = document.documentElement.scrollHeight - innerHeight;
    expect(last).toBeGreaterThan(200);
    for (const y of [last / 2, last]) {
      window.scrollTo(0, y);
      await settle();
      const { bottom } = previewBox().getBoundingClientRect();
      expect(bottom, `at ${y}`).toBeLessThanOrEqual(bar().getBoundingClientRect().top + 0.5);
    }
  });

  for (const scheme of ["dark", "light"] as const) {
    it(`keeps the last control above the bar, before and after an error row, ${scheme}`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      await mount();
      expect(document.documentElement.scrollHeight).toBeGreaterThan(window.innerHeight);

      await expectClearOfBar(lastControl(), "idle bar");
      await page.screenshot({ path: `${SHOTS}/idle-${scheme}.png` });

      const idleHeight = bar().getBoundingClientRect().height;
      fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
      const ratio = paintedRatio(screen.getByText("Unsaved changes"));
      expect(ratio, `Unsaved changes measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
      authFetchMock.mockResolvedValueOnce(json({ error: "Could not save the invite." }, 500));
      fireEvent.click(screen.getByRole("button", { name: "Save invite" }));
      await waitFor(() => screen.getByText("Could not save the invite."));
      await settle();
      expect(bar().getBoundingClientRect().height).toBeGreaterThan(idleHeight);

      await expectClearOfBar(lastControl(), "bar with error row");
      await page.screenshot({ path: `${SHOTS}/error-${scheme}.png` });
    });
  }

  it("lets the Save button take focus without moving the page", async () => {
    await mount();
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
    await settle();
    window.scrollTo(0, 120);
    await settle();
    const before = window.scrollY;
    const save = screen.getByRole("button", { name: "Save invite" });
    expect(parseFloat(getComputedStyle(save).scrollMarginBottom)).toBe(0);
    save.focus();
    await settle();
    expect(window.scrollY).toBe(before);
  });
});

describe("InviteBuilder save bar on a phone, over its tab bar", () => {
  afterEach(async () => {
    delete document.documentElement.dataset["tabBar"];
    await setBrowserText(16);
  });

  const onAPhone = async (text: number) => {
    await page.viewport(390, 700);
    await setBrowserText(text);
    document.documentElement.dataset["tabBar"] = "";
    render(() => (
      <div class="@container/frame">
        <InviteBuilder
          weddingId="wed_1"
          weddingSlug="anita-ben"
          weddingName="Anita & Ben"
          view="template"
          canEdit
          entitlements={[]}
        />
        <div style={{ height: "var(--foot-h)" }} />
      </div>
    ));
    await waitFor(() => screen.getByText("Save invite"));
    await settle();
  };

  it("stands on the tab bar at 16 px text, all of it in view, and controls stop above it", async () => {
    await onAPhone(16);
    const tabBarTop = window.innerHeight - 64;
    expect(bar().getBoundingClientRect().bottom).toBeCloseTo(tabBarTop, 0);
    await page.screenshot({ path: `${SHOTS}/phone-16.png` });

    const control = lastControl();
    control.focus();
    await settle();
    expect(control.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      bar().getBoundingClientRect().top + 0.5,
    );
  });

  it("scrolls with the form at 24 px text, and holds no room under a control", async () => {
    await onAPhone(24);
    expect(getComputedStyle(bar()).position).toBe("static");
    expect(bar().closest("form")!.style.getPropertyValue("--save-bar-h")).toBe("0px");
    const margin = parseFloat(getComputedStyle(lastControl()).scrollMarginBottom);
    expect(margin).toBeCloseTo(4 * 24 + 12, 1);
  });
});

describe("InviteBuilder save bar where the window is short, and on paper", () => {
  const inFrame = async (width: number, height: number) => {
    await page.viewport(width, height);
    render(() => (
      <div class="@container/frame">
        <InviteBuilder
          weddingId="wed_1"
          weddingSlug="anita-ben"
          weddingName="Anita & Ben"
          view="template"
          canEdit
          entitlements={[]}
        />
      </div>
    ));
    await waitFor(() => screen.getByText("Save invite"));
    await settle();
  };
  const longLine = () => screen.getByText(/^Copy, colours/);

  it("keeps the button and gives up its long line on a phone unfolded on its side", async () => {
    await inFrame(951, 585);
    expect(longLine()).not.toBeVisible();
    expect(screen.getByRole("button", { name: "Save invite" })).toBeVisible();
    const unfolded = bar().getBoundingClientRect().height;
    await page.viewport(951, 800);
    await settle();
    expect(longLine()).toBeVisible();
    expect(bar().getBoundingClientRect().height).toBeGreaterThan(unfolded);
  });

  it("is not printed", async () => {
    await inFrame(1000, 800);
    const box = bar();
    expect(box).toBeVisible();
    await commands.emulateMedia({ media: "print" });
    expect(box).not.toBeVisible();
    await commands.emulateMedia({ media: null });
  });
});

describe("InviteBuilder stuck stack, as laid out", () => {
  it("stops a control reached backwards below the top bar and the view bar", async () => {
    render(() => (
      <div style={{ "--chrome-h": "3.5rem", "--bar-h": "2.5rem" }}>
        <div
          class="bg-bg sticky top-0 z-30"
          style={{ height: "var(--chrome-h)" }}
          data-testid="top-bar"
        />
        <div
          class="bg-bg sticky z-20"
          style={{ top: "var(--chrome-h)", height: "var(--bar-h)" }}
          data-testid="view-bar"
        />
        <InviteBuilder
          weddingId="wed_1"
          weddingSlug="anita-ben"
          weddingName="Anita & Ben"
          view="template"
          canEdit
          entitlements={[]}
        />
      </div>
    ));
    await waitFor(() => screen.getByText("Save invite"));
    await settle();
    const viewBar = screen.getByTestId("view-bar");
    const stackBottom = () => viewBar.getBoundingClientRect().bottom;
    const control = screen.getAllByRole("radio")[0]!;

    window.scrollTo(0, document.documentElement.scrollHeight);
    await settle();
    expect(control.getBoundingClientRect().top, "control starts out of view").toBeLessThan(
      stackBottom(),
    );
    (document.activeElement as HTMLElement | null)?.blur();
    control.focus();
    await settle();

    expect(parseFloat(getComputedStyle(control).scrollMarginTop)).toBeCloseTo(104, 1);
    expect(control.getBoundingClientRect().top).toBeGreaterThanOrEqual(stackBottom() - 0.5);
  });
});
