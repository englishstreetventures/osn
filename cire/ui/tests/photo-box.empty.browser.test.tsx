import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it } from "vitest";
import { commands } from "vitest/browser";

import PhotoBox from "../src/photo-box";

import "./test-support/tailwind.css";

const setForcedColors = (forcedColors: "active" | "none") =>
  (
    commands as unknown as {
      emulateMedia: (o: { forcedColors: "active" | "none" }) => Promise<void>;
    }
  ).emulateMedia({ forcedColors });

afterEach(async () => {
  await setForcedColors("none");
  cleanup();
});

const DRAWN = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"/>')}`;

const draw = (src: string | null) =>
  render(() => (
    <PhotoBox src={src} altText="" business="Rosewood Barn" class="w-32">
      <span aria-hidden="true" class="block size-full" data-testid="letter">
        R
      </span>
    </PhotoBox>
  )).container.firstElementChild!;

const look = (box: Element) => {
  const { width, height } = box.getBoundingClientRect();
  const { backgroundColor, borderRadius, borderTopWidth } = getComputedStyle(box);
  return { width, height, backgroundColor, borderRadius, borderTopWidth };
};

it.each(["none", "active"] as const)(
  "draws what it is given in a photo's own box where there is no photo, with forced colours %s",
  async (forcedColors) => {
    await setForcedColors(forcedColors);
    const [photo, empty] = [draw(DRAWN), draw(null)];
    expect(look(empty)).toEqual(look(photo));
    expect(empty.contains(screen.getByTestId("letter"))).toBe(true);
    expect(empty.querySelector("img")).toBeNull();
  },
);

it("says nothing of a photo there is not", () => {
  expect(draw(null).textContent.trim()).toBe("R");
  expect(screen.queryByText(/Photo from/)).toBeNull();
});
