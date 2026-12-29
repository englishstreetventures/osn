import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});
vi.mock("../../src/components/ImageCropModal", async () => {
  const { cropDialogMock } = await import("../test-support/crop-dialog");
  return cropDialogMock();
});

import InviteBuilder from "../../src/components/InviteBuilder";
import { CROP, cropDialog, dialogGone, pressCrop, THEIRS } from "../test-support/crop-dialog";
import { authFetchMock, resetOrganiserMocks, toastSuccess } from "../test-support/mocks";

type Slot = "hero" | "story" | "footer";

const WORDS = "Someone changed this photo while you were cropping it, so nothing was saved.";
const NOT_READ = "Could not reload the invite. Reload the page to see what was saved.";
const url = (slot: Slot, version: string) =>
  `/api/organiser/weddings/wed_1/invite/image/${slot}?v=${version}`;

const INVITE = {
  frameId: "classic",
  envelopeId: null,
  envelopeEntitled: true,
  hero: {
    title: null,
    subtitle: null,
    imageUrl: url("hero", "a1-28") as string | null,
    imageCrop: null as object | null,
    imageCropMobile: null as object | null,
  },
  story: {
    eyebrow: null,
    heading: null,
    body: null,
    imageUrl: url("story", "a1") as string | null,
    imageCrop: null as object | null,
  },
  footer: {
    message: null,
    imageUrl: url("footer", "a1") as string | null,
    imageCrop: null as object | null,
  },
  heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
  theme: {
    headingFont: null,
    bodyFont: null,
    palettePreset: null,
    palette: { ground: null, card: null, ink: null, gilt: null, bloom: null },
    tones: { hero: null, story: null, details: null, welcome: null },
  },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let stored: typeof INVITE;
let crops: { path: string; body: unknown }[];
let answersReads: boolean;

beforeEach(() => {
  stored = INVITE;
  crops = [];
  answersReads = true;
  authFetchMock.mockImplementation(async (at: string, init?: RequestInit) => {
    if (!init?.method) return answersReads ? json(stored) : json({}, 500);
    crops.push({ path: at.slice(at.indexOf("/invite/")), body: JSON.parse(String(init.body)) });
    const error = "The photo changed while it was being cropped, so nothing was saved.";
    return json({ error, reason: "image_changed" }, 409);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetOrganiserMocks();
});

const section = (slot: Slot) =>
  document.getElementById(slot === "footer" ? "invite-closing" : `invite-${slot}`)!;
const button = (slot: Slot, name: string) =>
  within(section(slot)).queryByRole("button", { name, hidden: true });
const title = () => screen.getByLabelText<HTMLInputElement>("Couple title");
const notice = () =>
  screen.queryAllByRole("alert", { hidden: true }).find((el) => el.textContent?.includes(WORDS));

async function openCrop(slot: Slot, opener: string) {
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
  fireEvent.input(title(), { target: { value: "Anita & Ben" } });
  fireEvent.click(button(slot, opener)!);
  await cropDialog();
}

it.each([
  { slot: "hero", opener: "Crop", version: "a1-28", screen: undefined },
  { slot: "hero", opener: "Phone crop", version: "a1-28", screen: "mobile" },
  { slot: "story", opener: "Crop", version: "a1", screen: undefined },
  { slot: "footer", opener: "Crop", version: "a1", screen: undefined },
] as const)(
  "$opener of a $slot photo a co-host replaced says so, shows the new one and keeps what was typed",
  async ({ slot, opener, version, screen: phone }) => {
    await openCrop(slot, opener);
    stored = {
      ...INVITE,
      [slot]: { ...INVITE[slot], imageUrl: url(slot, "b2"), imageCrop: THEIRS },
    };

    pressCrop("Save crop");

    await dialogGone();
    await waitFor(() => expect(notice()).toBeDefined());
    expect(section(slot)).toContainElement(notice()!);
    expect(crops).toEqual([
      {
        path: `/invite/image/${slot}/crop`,
        body: { crop: CROP, imageVersion: version, ...(phone ? { screen: phone } : {}) },
      },
    ]);
    const photo = within(section(slot)).getByRole("img", { name: /\(cropped\)$/, hidden: true });
    expect(photo.style.backgroundImage).toContain("v=b2");
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(title().value).toBe("Anita & Ben");

    fireEvent.click(button(slot, opener)!);
    expect((await cropDialog()).dataset["image"]).toContain("v=b2");
    expect(notice()).toBeUndefined();
  },
);

it("a reset for a photo that changed is told the same, and is not called a reset", async () => {
  await openCrop("hero", "Phone crop");
  stored = { ...INVITE, hero: { ...INVITE.hero, imageUrl: url("hero", "b2-28") } };
  pressCrop("Reset to full image");
  await waitFor(() => expect(notice()).toBeDefined());
  expect(crops[0]?.body).toEqual({ crop: null, screen: "mobile", imageVersion: "a1-28" });
  expect(toastSuccess).not.toHaveBeenCalled();
});

it("a photo a co-host removed leaves none, the words and the reader on the picker", async () => {
  await openCrop("story", "Crop");
  stored = { ...INVITE, story: { ...INVITE.story, imageUrl: null } };
  pressCrop("Save crop");
  await waitFor(() => expect(notice()).toBeDefined());
  expect(button("story", "Crop")).toBeNull();
  expect(section("story").querySelector('input[type="file"]')).toHaveFocus();
  expect(title().value).toBe("Anita & Ben");
});

it("says the photo changed even when the invite cannot be read again", async () => {
  await openCrop("hero", "Crop");
  answersReads = false;
  pressCrop("Save crop");
  await waitFor(() => expect(notice()).toBeDefined());
  expect(screen.getByText(NOT_READ)).toBeInTheDocument();
  expect(toastSuccess).not.toHaveBeenCalled();
});

it.each([
  [
    "another photo is chosen",
    () => {
      const picker = section("story").querySelector<HTMLInputElement>('input[type="file"]')!;
      const file = new File(["photo"], "next.png", { type: "image/png" });
      fireEvent.change(picker, { target: { files: [file] } });
    },
  ],
  [
    "the photo is removed",
    () => {
      vi.stubGlobal("confirm", () => true);
      fireEvent.click(button("story", "Remove")!);
    },
  ],
])("the words go when %s", async (_what, act) => {
  await openCrop("story", "Crop");
  stored = { ...INVITE, story: { ...INVITE.story, imageUrl: url("story", "b2") } };
  pressCrop("Save crop");
  await waitFor(() => expect(notice()).toBeDefined());
  expect(section("story").querySelector('input[type="file"]')).not.toHaveFocus();
  authFetchMock.mockImplementation(async () => json(stored));
  act();
  await waitFor(() => expect(notice()).toBeUndefined());
});
