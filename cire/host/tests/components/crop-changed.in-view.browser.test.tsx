import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => null }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
}));
vi.mock("../../src/components/ImageCropModal", async () => {
  const { cropDialogMock } = await import("../test-support/crop-dialog");
  return cropDialogMock();
});

import InviteBuilder from "../../src/components/invite/InviteBuilder";
import { cropDialog, dialogGone, pressCrop, THEIRS } from "../test-support/crop-dialog";
import { cardButton, eventForm } from "../test-support/event-page";
import { openInPortal, resetPortal } from "../test-support/event-portal";
import { eventRow, json } from "../test-support/event-server";
import { topBar } from "../test-support/organiser-page";
import { settle } from "../test-support/picture-each";

const WORDS = /^Someone changed this photo/;
const PHONE = [390, 844] as const;

const box = (el: Element) => el.getBoundingClientRect();

const between = (el: Element, top: number, foot: number) =>
  box(el).top >= top - 0.5 && box(el).bottom <= foot + 0.5;

async function scrollToStandOn(el: Element, foot: () => number) {
  const pane = el.closest("[data-bench-side]");
  const off = () => box(el).bottom - foot();
  await expect
    .poll(async () => {
      (pane ?? window).scrollBy(0, off());
      await settle();
      return Math.abs(off());
    })
    .toBeLessThan(2);
}

afterEach(() => {
  cleanup();
  resetPortal(authFetch);
});

describe.each([PHONE, [1280, 800]] as const)(
  "a refused crop of an event's photo is said in view, at %i by %i",
  (...size) => {
    it.each([
      ["another photo, cropped", { imageUrl: "/api/photos/evt_1?v=b2", imageCrop: THEIRS }],
      ["no photo", { imageUrl: null, imageCrop: null }],
    ])("where there is %s now", async (_now, theirs) => {
      const stored = eventRow({
        id: "evt_1",
        name: "Ceremony",
        startAt: "2026-11-14T15:00:00+11:00",
        endAt: "2026-11-14T17:00:00+11:00",
        imageUrl: "/api/photos/evt_1?v=a1",
        imageCrop: null,
      });
      const server = await openInPortal(authFetch, [stored], size);
      cardButton("Ceremony").click();
      const form = await eventForm();
      await settle();
      const foot = () => box(form.querySelector("[data-event-foot]")!).top;
      const opener = within(form).getByRole("button", { name: "Crop photo" });
      await scrollToStandOn(opener, foot);
      opener.click();
      await cropDialog();
      server.coHostPhoto("evt_1", theirs);

      pressCrop("Save crop");
      await dialogGone();
      const words = await screen.findByText(WORDS);
      await settle();

      const top = form.closest("[data-bench-side]") ? 0 : Math.max(0, box(topBar()).bottom);
      expect({
        words: between(words, top, foot()),
        picker: between(within(form).getByLabelText("Event photo"), top, foot()),
      }).toEqual({ words: true, picker: true });
    });
  },
);

const url = (version: string) => `/api/organiser/weddings/wed_1/invite/image/hero?v=${version}`;

const INVITE = {
  frameId: "classic",
  hero: {
    title: null,
    subtitle: null,
    imageUrl: url("a1-28") as string | null,
    imageCrop: null as object | null,
  },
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

describe.each([PHONE, [1280, 460]] as const)(
  "a refused crop of an invite photo is said in view, at %i by %i",
  (...size) => {
    it.each([
      ["another photo, cropped", { imageUrl: url("b2-28"), imageCrop: THEIRS }],
      ["no photo", { imageUrl: null, imageCrop: null }],
    ])("where there is %s now", async (_now, theirs) => {
      let stored = INVITE;
      authFetch.mockImplementation(async (_at: string, init?: RequestInit) =>
        init?.method ? json({ error: "Changed", reason: "image_changed" }, 409) : json(stored),
      );
      await page.viewport(...size);
      render(() => (
        <InviteBuilder
          weddingId="wed_1"
          weddingSlug="anita-ben"
          weddingName="Anita & Ben"
          view="content"
          canEdit
          entitlements={[]}
        />
      ));
      const save = await screen.findByRole("button", { name: "Save invite" });
      await settle();
      const foot = () => box(save.closest(".sticky")!).top;
      const hero = within(document.getElementById("invite-hero")!);
      const opener = hero.getByRole("button", { name: "Crop" });
      await scrollToStandOn(opener, foot);
      opener.click();
      await cropDialog();
      stored = { ...INVITE, hero: { ...INVITE.hero, ...theirs } };

      pressCrop("Save crop");
      await dialogGone();
      const words = await screen.findByText(WORDS);
      await settle();

      expect({
        words: between(words, 0, foot()),
        picker: between(hero.getByLabelText(/: choose a picture$/), 0, foot()),
      }).toEqual({ words: true, picker: true });
    });
  },
);
