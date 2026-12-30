import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";

import ImageField from "../../../src/components/invite/ImageField";

afterEach(cleanup);

const saved = async () => "saved" as const;

describe("ImageField", () => {
  it("names its file picker by the picture it sets", () => {
    render(() => (
      <ImageField
        label="Hero image"
        slot="hero"
        url={null}
        crop={null}
        onSelect={() => {}}
        onRemove={() => {}}
        onSaveCrop={saved}
      />
    ));
    const picker = document.querySelector('input[type="file"]');
    expect(picker).toHaveAccessibleName("Hero image: choose a picture");
    expect(screen.queryByRole("button", { name: "Crop" })).toBeNull();
  });

  it.each([
    { opener: "Crop", mobile: false },
    { opener: "Phone crop", mobile: true },
  ])("opens the $opener dialog again after it closes", async ({ opener, mobile }) => {
    render(() => (
      <ImageField
        label="Hero image"
        slot="hero"
        url="/uploads/hero.png"
        crop={null}
        cropMobile={null}
        onSelect={() => {}}
        onRemove={() => {}}
        onSaveCrop={saved}
        onSaveCropMobile={mobile ? saved : undefined}
      />
    ));
    const cropDialog = () => screen.queryByRole("dialog", { name: "Frame the image" });

    fireEvent.click(screen.getByRole("button", { name: opener }));
    await waitFor(() => expect(cropDialog()).not.toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(cropDialog()).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: opener }));
    await waitFor(() => expect(cropDialog()).not.toBeNull());
    expect(cropDialog()).toHaveAttribute("open");
  });
});
