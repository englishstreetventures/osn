import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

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

import { patchCachedEvent } from "../../src/lib/events-store";
import { CROP, cropDialog, dialogGone, pressCrop, THEIRS } from "../test-support/crop-dialog";
import {
  cardOf,
  choosePhoto,
  formGone,
  openEvents,
  openForm,
  pressSave,
  resetEventPage,
  type,
} from "../test-support/event-page";
import {
  CEREMONY,
  createEventServer,
  heldBack,
  json,
  RECEPTION,
  WEDDING,
} from "../test-support/event-server";

const OLD = "/api/photos/evt_1?v=a1";
const NEW = "/api/photos/evt_1?v=b2";
const WORDS = "Someone changed this photo while you were cropping it, so nothing was saved.";
const CROP_PATH = "/events/evt_1/image/crop";

type Server = ReturnType<typeof createEventServer>;

const formPhoto = () => document.querySelector<HTMLElement>('[data-pick-field="photo"]')!;
const cardPhoto = () => cardOf("Ceremony").querySelector("img");
const drawnInForm = () => {
  const img = formPhoto().querySelector("img");
  return img ? img.src : (formPhoto().querySelector<HTMLElement>("[style]")?.style.cssText ?? "");
};
const notice = () => screen.queryAllByRole("alert").find((el) => el.textContent?.includes(WORDS));

async function openCrop(server: Server) {
  await openEvents(server);
  await openForm("Ceremony");
  type("Address", "The Old Grounds");
  fireEvent.click(screen.getByRole("button", { name: "Crop photo" }));
  await cropDialog();
}

const withPhoto = () => createEventServer([{ ...CEREMONY, imageUrl: OLD }, RECEPTION]);

afterEach(() => {
  cleanup();
  resetEventPage();
});

describe("a crop of a photo a co-host replaced meanwhile", () => {
  it.each(["Save crop", "Reset to full image"])(
    "on %s, closes the dialog, says so, shows the new photo and keeps what was typed",
    async (press) => {
      const server = withPhoto();
      await openCrop(server);
      server.coHostPhoto("evt_1", { imageUrl: NEW, imageCrop: THEIRS });

      pressCrop(press);

      await dialogGone();
      await waitFor(() => expect(notice()).toBeVisible());
      expect(formPhoto()).toContainElement(notice()!);
      expect(server.sentTo(CROP_PATH)).toEqual([
        {
          method: "PUT",
          path: CROP_PATH,
          body: { crop: press === "Save crop" ? CROP : null, imageVersion: "a1" },
        },
      ]);
      expect(drawnInForm()).toContain("v=b2");
      expect(cardPhoto()?.src).toContain("v=b2");
      expect(cardPhoto()).toHaveStyle({ "object-position": "75.0% 50.0%" });
      expect(screen.getByLabelText("Address")).toHaveValue("The Old Grounds");

      pressSave();
      await formGone();
      expect(server.state.events[0]?.address).toBe("The Old Grounds");
      expect(server.state.events[0]).toMatchObject({ imageUrl: NEW, imageCrop: THEIRS });
    },
  );

  it("crops the new photo on the next try, and the words go when the dialog opens", async () => {
    const server = withPhoto();
    await openCrop(server);
    server.coHostPhoto("evt_1", { imageUrl: NEW, imageCrop: null });
    pressCrop("Save crop");
    await waitFor(() => expect(notice()).toBeVisible());

    fireEvent.click(screen.getByRole("button", { name: "Crop photo" }));
    expect((await cropDialog()).dataset["image"]).toContain("v=b2");
    expect(notice()).toBeUndefined();
    pressCrop("Save crop");

    await dialogGone();
    expect(server.sentTo(CROP_PATH).at(-1)?.body).toEqual({ crop: CROP, imageVersion: "b2" });
    expect(server.state.events[0]?.imageCrop).toEqual(CROP);
    expect(notice()).toBeUndefined();
  });

  it("names the photo the dialog opened on, though the events were read again under it", async () => {
    const server = withPhoto();
    await openCrop(server);
    server.coHostPhoto("evt_1", { imageUrl: NEW, imageCrop: null });
    patchCachedEvent(WEDDING, "evt_1", { imageUrl: NEW, imageCrop: null });
    await waitFor(() => expect(cardPhoto()?.src).toContain("v=b2"));
    expect((await cropDialog()).dataset["image"]).toContain("v=a1");

    pressCrop("Save crop");

    await waitFor(() => expect(notice()).toBeVisible());
    expect(server.sentTo(CROP_PATH)[0]?.body).toEqual({ crop: CROP, imageVersion: "a1" });
    expect(server.state.events[0]?.imageCrop).toBeNull();
  });
});

describe("a crop of a photo a co-host removed meanwhile", () => {
  it("closes the dialog, says so, shows no photo and puts the reader on the picker", async () => {
    const server = withPhoto();
    await openCrop(server);
    server.coHostPhoto("evt_1", { imageUrl: null, imageCrop: null });

    pressCrop("Save crop");

    await dialogGone();
    await waitFor(() => expect(notice()).toBeVisible());
    expect(drawnInForm()).toBe("");
    expect(cardPhoto()).toBeNull();
    expect(within(formPhoto()).queryByRole("button", { name: "Crop photo" })).toBeNull();
    expect(screen.getByLabelText("Event photo")).toHaveFocus();
    expect(screen.getByLabelText("Address")).toHaveValue("The Old Grounds");
  });
});

it.each([
  ["another photo is chosen", () => void choosePhoto()],
  [
    "the photo is taken off",
    () => void fireEvent.click(screen.getByRole("button", { name: "Remove photo" })),
  ],
])("the words go when %s", async (_what, act) => {
  const server = withPhoto();
  await openCrop(server);
  server.coHostPhoto("evt_1", { imageUrl: NEW, imageCrop: null });
  pressCrop("Save crop");
  await waitFor(() => expect(notice()).toBeVisible());
  act();
  await waitFor(() => expect(notice()).toBeUndefined());
});

it("the words do not come back when the next try is cancelled", async () => {
  const server = withPhoto();
  await openCrop(server);
  server.coHostPhoto("evt_1", { imageUrl: NEW, imageCrop: null });
  pressCrop("Save crop");
  await waitFor(() => expect(notice()).toBeVisible());
  expect(screen.getByLabelText("Event photo")).not.toHaveFocus();

  fireEvent.click(screen.getByRole("button", { name: "Crop photo" }));
  await cropDialog();
  pressCrop("Cancel");

  await dialogGone();
  expect(notice()).toBeUndefined();
});

it("a refusal for another reason leaves the dialog open and the photo as it was", async () => {
  const server = withPhoto();
  await openCrop(server);
  server.on.crop = () => json({ error: "Not now", reason: "another_reason" }, 409);
  pressCrop("Save crop");
  await waitFor(async () => expect((await cropDialog()).dataset["thrown"]).toBe(""));
  expect(notice()).toBeUndefined();
  expect(cardPhoto()?.src).toContain("v=a1");
});

it("a crop stored just before the photo was replaced is not drawn on the new photo", async () => {
  const server = withPhoto();
  await openCrop(server);
  const { wait, release } = heldBack<Response>();
  server.on.crop = () => wait;
  pressCrop("Save crop");
  patchCachedEvent(WEDDING, "evt_1", { imageUrl: NEW, imageCrop: null });
  await waitFor(() => expect(cardPhoto()?.src).toContain("v=b2"));

  release(json({ eventId: "evt_1", crop: CROP }));

  await dialogGone();
  expect(cardPhoto()?.style.objectPosition).toBe("");
  expect(notice()).toBeUndefined();
});
