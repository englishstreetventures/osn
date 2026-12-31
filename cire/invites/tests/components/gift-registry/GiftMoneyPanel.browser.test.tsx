import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import { GiftMoneyPanel } from "../../../src/components/gift-registry/GiftMoneyPanel";
import { wearFrame } from "../../test-support/frame-sheet";

wearFrame("classic");

const emulateMedia = (options: { forcedColors: "active" | "none" }) =>
  (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
    options,
  );

afterEach(async () => {
  cleanup();
  await emulateMedia({ forcedColors: "none" });
});

async function filled(radio: HTMLElement): Promise<boolean> {
  const circle = radio.nextElementSibling!;
  const shot: unknown = await page.screenshot({ element: circle, save: false, base64: true });
  const image = new Image();
  image.src = `data:image/png;base64,${typeof shot === "string" ? shot : (shot as { base64: string }).base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const pen = canvas.getContext("2d")!;
  pen.drawImage(image, 0, 0);
  const [r = 0, g = 0, b = 0] = pen.getImageData(
    Math.floor(image.width / 2),
    Math.floor(image.height / 2),
    1,
    1,
  ).data;
  return r + g + b < 200;
}

describe("what a money gift is for, in a contrast theme", () => {
  it("fills the circle of the fund chosen, and of no other", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => (
      <GiftMoneyPanel
        apiUrl="https://api.test"
        slug="w"
        currency="AUD"
        inviteHref="/w"
        funds={[
          {
            id: "f1",
            title: "Honeymoon",
            description: null,
            imageName: null,
            imageCrop: null,
            sortOrder: 0,
          },
        ]}
      />
    ));
    const anywhere = screen.getByRole("radio", { name: /Wherever they choose/ });
    const honeymoon = screen.getByRole("radio", { name: /Honeymoon/ });
    expect([await filled(anywhere), await filled(honeymoon)]).toEqual([true, false]);
    await userEvent.click(screen.getByText("Honeymoon"));
    expect([await filled(anywhere), await filled(honeymoon)]).toEqual([false, true]);
  });
});
