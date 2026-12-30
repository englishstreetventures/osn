import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import PhotoBox, { StillPhotoBox } from "../src/photo-box";

import "./test-support/tailwind.css";

afterEach(cleanup);

const DRAWN = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="900"><path d="M0 0h300v900H0z"/></svg>')}`;
const UNREADABLE = "data:image/webp,none";

const draw = (src: string, altText = "") =>
  render(() => <PhotoBox src={src} altText={altText} business="Rosewood Barn" class="w-32" />)
    .container.firstElementChild!;
const size = (el: Element) => {
  const { width, height } = el.getBoundingClientRect();
  return `${width}x${height}`;
};

describe("a listing's photo in its box", () => {
  it("fills 4:3 whatever the photo's own shape", async () => {
    const box = draw(DRAWN);
    const image = screen.getByRole<HTMLImageElement>("img");
    await waitFor(() => expect(image.naturalHeight).toBe(900));
    expect(size(box)).toBe("128x96");
    expect(size(image)).toBe("128x96");
    expect(getComputedStyle(image).objectFit).toBe("cover");
  });

  it("is named by its description, or by whose photo it is", () => {
    draw(DRAWN, "The barn at dusk");
    expect(screen.getByRole("img", { name: "The barn at dusk" })).toBeTruthy();
    cleanup();
    draw(DRAWN);
    expect(screen.getByRole("img", { name: "Photo from Rosewood Barn" })).toBeTruthy();
  });

  it("is plain, in the same room, when the photo cannot be read", async () => {
    const box = draw(UNREADABLE);
    await waitFor(() => expect(screen.queryByRole("img")).toBeNull());
    expect(size(box)).toBe("128x96");
  });

  it("draws the next photo after one that could not be read", async () => {
    const [src, setSrc] = createSignal(UNREADABLE);
    render(() => <PhotoBox src={src()} altText="" business="Rosewood Barn" class="w-32" />);
    await waitFor(() => expect(screen.queryByRole("img")).toBeNull());

    setSrc(DRAWN);
    const image = await screen.findByRole<HTMLImageElement>("img");
    await waitFor(() => expect(image.naturalHeight).toBe(900));
  });

  it("holds the same room as the still one an outline draws", () => {
    const still = render(() => <StillPhotoBox class="w-32" />).container.firstElementChild!;
    expect(size(still)).toBe("128x96");
  });
});
