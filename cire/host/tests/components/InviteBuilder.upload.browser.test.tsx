import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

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
    apiUrl: (path: string) => `https://photos.example${path}`,
    isAuthExpired: () => false,
    redirectToLogin: () => {},
  };
});
vi.mock("@cire/invite-frames", () => ({
  FRAMES: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_FRAME_ID: "classic",
}));

import InviteBuilder from "../../src/components/invite/InviteBuilder";

const SHOTS = "../../../../e2e-artifacts/cire-host/invite-builder-upload";

const CUSTOMISATION = {
  frameId: "classic",
  hero: { title: null, subtitle: null, imageUrl: "/api/invite/anita-ben/image/hero?v=1" },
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

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

let finishUpload: () => void;

const picker = () => document.querySelector<HTMLInputElement>('#invite-hero input[type="file"]')!;
const photo = () => new File(["x"], "hero.jpg", { type: "image/jpeg" });

async function mount(width: number) {
  await page.viewport(width, 900);
  render(() => (
    <div class="@container/frame">
      <InviteBuilder
        weddingId="wed_1"
        weddingSlug="anita-ben"
        weddingName="Anita & Ben"
        view="content"
        canEdit
        entitlements={[]}
      />
    </div>
  ));
  await waitFor(() => expect(picker()).not.toBeNull());
}

beforeEach(async () => {
  await commands.servePhotos();
  authFetchMock.mockImplementation((_: string, init?: RequestInit) =>
    init?.method
      ? new Promise<Response>((resolve) => (finishUpload = () => resolve(json(CUSTOMISATION))))
      : Promise.resolve(json(CUSTOMISATION)),
  );
});

afterEach(async () => {
  cleanup();
  authFetchMock.mockReset();
  window.scrollTo(0, 0);
  await commands.emulateMedia({ colorScheme: "no-preference" });
});

describe("InviteBuilder while the hero image uploads, as laid out", () => {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      it(`shows the line under the controls at ${width}px, ${scheme}`, async () => {
        await commands.emulateMedia({ colorScheme: scheme });
        await mount(width);
        await userEvent.upload(picker(), photo());

        const line = await waitFor(() => screen.getByText("Saving that picture…"));
        expect(line.getBoundingClientRect().top).toBeGreaterThanOrEqual(
          picker().getBoundingClientRect().bottom,
        );
        expect(getComputedStyle(picker()).opacity).toBe("0.4");
        picker().scrollIntoView({ block: "center" });
        await page.screenshot({ path: `${SHOTS}/busy-${width}-${scheme}.png` });
      });
    }
  }

  it("gives focus back to the picker when the upload ends", async () => {
    await mount(1280);
    picker().focus();
    await userEvent.upload(picker(), photo());
    await waitFor(() => expect(picker().disabled).toBe(true));
    await waitFor(() => expect(document.activeElement).toBe(document.body));

    finishUpload();

    await waitFor(() => expect(picker().disabled).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(picker()));
  });

  it("leaves focus where the host has put it in the meantime", async () => {
    await mount(1280);
    picker().focus();
    await userEvent.upload(picker(), photo());
    await waitFor(() => expect(picker().disabled).toBe(true));
    const title = screen.getByLabelText("Couple title");
    title.focus();

    finishUpload();

    await waitFor(() => expect(picker().disabled).toBe(false));
    expect(document.activeElement).toBe(title);
  });
});
