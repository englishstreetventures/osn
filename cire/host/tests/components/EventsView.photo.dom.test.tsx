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
vi.mock("../../src/components/ImageCropModal", () => ({
  default: (props: { initialCrop: object | null }) => (
    <output aria-label="First box">{JSON.stringify(props.initialCrop)}</output>
  ),
}));

import {
  cardOf,
  choosePhoto,
  formGone,
  openEvents,
  openForm,
  pressDelete,
  pressSave,
  resetEventPage,
} from "../test-support/event-page";
import { CEREMONY, createEventServer, RECEPTION } from "../test-support/event-server";

const CROP = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 };
const PHOTO = { ...CEREMONY, imageUrl: "/api/photos/evt_1?v=a1" };

const cardPhoto = () => cardOf("Ceremony").querySelector("img")!;

afterEach(() => {
  cleanup();
  resetEventPage();
});

describe("the question before a delete", () => {
  it("lists the photo of an event that has one, and of no other", async () => {
    await openEvents(createEventServer([PHOTO, RECEPTION]));
    const asked = async (name: string) => {
      await openForm(name);
      pressDelete();
      const dialog = await screen.findByRole("dialog");
      const lines = within(dialog)
        .queryAllByRole("listitem")
        .map((line) => line.textContent);
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      return lines;
    };
    expect(await asked("Ceremony")).toContain("Its photo");
    expect(await asked("Reception")).not.toContain("Its photo");
  });
});

describe("a photo with a stored crop", () => {
  it("opens the crop dialog on the stored box", async () => {
    await openEvents(createEventServer([{ ...PHOTO, imageCrop: CROP }, RECEPTION]));
    await openForm("Ceremony");
    fireEvent.click(screen.getByRole("button", { name: "Crop photo" }));
    expect((await screen.findByLabelText("First box")).textContent).toBe(JSON.stringify(CROP));
  });

  it("gives way to a new photo, drawn whole until it is cropped", async () => {
    const server = createEventServer([{ ...PHOTO, imageCrop: CROP }, RECEPTION]);
    await openEvents(server);
    expect(cardPhoto().style.objectPosition).toBe("35.0% 40.0%");
    await openForm("Ceremony");
    choosePhoto();
    pressSave();
    await formGone();
    expect(server.photos()).toHaveLength(1);
    await waitFor(() => expect(cardPhoto().getAttribute("src")).toContain("?v="));
    expect(cardPhoto().style.objectPosition).toBe("");
    await openForm("Ceremony");
    fireEvent.click(screen.getByRole("button", { name: "Crop photo" }));
    expect((await screen.findByLabelText("First box")).textContent).toBe("null");
  });
});
