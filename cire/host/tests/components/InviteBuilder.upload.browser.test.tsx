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
  FRAMES: [
    { id: "classic", name: "Classic", tier: "free" },
    { id: "gala", name: "Gala", tier: "free" },
  ],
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
let reads: number;
let readHeld: boolean;
let finishRead: () => void;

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
  reads = 0;
  readHeld = false;
  authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return new Promise<Response>((resolve) => {
        finishUpload = () => resolve(json(CUSTOMISATION));
      });
    }
    if (init?.method) {
      const titled = url.endsWith("/text") ? JSON.parse(String(init.body)).heroTitle : null;
      return Promise.resolve(
        json({ ...CUSTOMISATION, hero: { ...CUSTOMISATION.hero, title: titled } }),
      );
    }
    reads += 1;
    if (!readHeld) return Promise.resolve(json(CUSTOMISATION));
    return new Promise<Response>((resolve) => {
      finishRead = () => resolve(json(CUSTOMISATION));
    });
  });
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

  for (const width of [390, 1280]) {
    it(`keeps the line's empty region in the page, taking no space, at ${width}px`, async () => {
      await mount(width);
      const region = document.querySelector<HTMLElement>('#invite-hero p[role="status"]')!;
      const field = region.parentElement!;
      expect(region.textContent).toBe("");
      expect(getComputedStyle(region).display).not.toBe("none");

      const height = field.getBoundingClientRect().height;
      region.style.display = "none";
      expect(field.getBoundingClientRect().height).toBe(height);
    });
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

describe("InviteBuilder while the invite is being read again, as laid out", () => {
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const preview = () => screen.getByRole("figure", { name: "Invite preview" });
  const save = () => screen.getByRole("button", { name: "Save invite" });

  it("shows, guards, previews and saves what is typed before the read lands", async () => {
    await mount(1280);
    await userEvent.upload(picker(), photo());
    await waitFor(() => expect(picker().disabled).toBe(true));
    screen.getByRole("radio", { name: /Gala/, hidden: true }).click();
    readHeld = true;
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    finishUpload();
    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() => expect(picker().disabled).toBe(false));

    await userEvent.type(screen.getByLabelText("Couple title"), "Zed Title");

    await waitFor(() => expect(screen.queryByText("Unsaved changes")).not.toBeNull());
    expect(screen.queryByText("All changes saved")).toBeNull();
    expect(leaving()).toBe(true);
    expect(preview().textContent).toContain("Zed Title");
    expect((save() as HTMLButtonElement).disabled).toBe(false);
    await page.screenshot({ path: `${SHOTS}/typed-during-read-1280.png` });

    await userEvent.click(save());
    await waitFor(() => expect(screen.queryByText("All changes saved")).not.toBeNull());
    expect(leaving()).toBe(false);
    finishRead();
  });
});
