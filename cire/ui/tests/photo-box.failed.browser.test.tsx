import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands } from "vitest/browser";

import PhotoBox, { StillPhotoBox } from "../src/photo-box";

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
const UNREADABLE = "data:image/webp,none";

const draw = (src: string, altText = "The barn at dusk") =>
  render(() => (
    <PhotoBox src={src} altText={altText} business="Rosewood Barn" class="w-32">
      <span aria-hidden="true" class="block size-full" data-testid="letter">
        R
      </span>
    </PhotoBox>
  )).container.firstElementChild!;

describe("a photo that cannot be read", () => {
  it("keeps its words for a screen reader, out of sight", async () => {
    const box = draw(UNREADABLE);
    const words = await screen.findByText("The barn at dusk");
    expect(words.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(box.contains(words)).toBe(true);
    expect(box.scrollWidth).toBe(box.clientWidth);
    cleanup();
    draw(UNREADABLE, "");
    expect(await screen.findByText("Photo from Rosewood Barn")).toBeTruthy();
  });

  it("draws in its place what it is given, in the same room", async () => {
    const box = draw(UNREADABLE);
    const letter = await screen.findByTestId("letter");
    expect(letter.getBoundingClientRect().width).toBe(128);
    expect(box.getBoundingClientRect().height).toBe(96);
  });

  it("draws nothing over a photo that can be", async () => {
    draw(DRAWN);
    await waitFor(() =>
      expect(screen.getByRole<HTMLImageElement>("img").naturalWidth).toBeGreaterThan(0),
    );
    expect(screen.queryByTestId("letter")).toBeNull();
    expect(screen.queryByText("The barn at dusk")).toBeNull();
  });
});

it("has an edge in a contrast theme, with a photo, without one and in an outline", async () => {
  const boxes = [draw(UNREADABLE), draw(DRAWN)];
  boxes.push(render(() => <StillPhotoBox class="w-32" />).container.firstElementChild!);
  const edges = () => boxes.map((box) => getComputedStyle(box).borderTopWidth);
  expect(edges()).toEqual(["0px", "0px", "0px"]);
  await setForcedColors("active");
  expect(edges()).toEqual(["1px", "1px", "1px"]);
});
