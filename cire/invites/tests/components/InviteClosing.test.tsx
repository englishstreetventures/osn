import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import {
  BAND_CAP_CLASS,
  BAND_CAP_PX,
  BAND_IMG_CLASS,
  BAND_MAX_HEIGHT,
  BAND_WIDTH_TRANSITION_CLASS,
  bandMaxWidth,
  InviteClosing,
} from "../../src/components/InviteClosing";
import { readAspectRatio, readBackgroundSize } from "../test-support/crop-styles";

const API = "https://api.test";
const IMG = "/api/invite/anita-ben/image/footer?v=7";

const closing = (el: HTMLElement) => el.querySelector("[data-invite-closing]");

const wideCropLayer = (el: HTMLElement) =>
  el.querySelector("[aria-hidden='true'].md\\:block") as HTMLElement | null;

describe("InviteClosing", () => {
  afterEach(cleanup);

  describe("emptiness (the whole section is conditional)", () => {
    it("renders nothing when neither a note nor an image is set", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} />);
      expect(closing(container)).toBeNull();
    });

    it("renders nothing for a whitespace-only note and no image", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} message="   " />);
      expect(closing(container)).toBeNull();
    });

    it("renders for a note alone", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} message="No boxed gifts please" />
      ));
      const section = closing(container) as HTMLElement;
      expect(section).toBeTruthy();
      expect(section.querySelector("p")?.textContent).toBe("No boxed gifts please");
      expect(section.querySelector("img")).toBeNull();
    });

    it("renders for an image alone", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} imageUrl={IMG} />);
      const section = closing(container) as HTMLElement;
      expect(section.querySelector("img")).toBeTruthy();
      expect(section.querySelector("p")).toBeNull();
    });
  });

  describe("visibility switch", () => {
    it("renders when switched on and it has content", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} visible message="No boxed gifts please" imageUrl={IMG} />
      ));
      expect(closing(container)).toBeTruthy();
    });

    it("renders nothing when switched off, even with a note and an image", () => {
      const { container } = render(() => (
        <InviteClosing
          apiUrl={API}
          visible={false}
          message="No boxed gifts please"
          imageUrl={IMG}
        />
      ));
      expect(closing(container)).toBeNull();
      expect(container.querySelector("img")).toBeNull();
    });

    it("renders nothing when switched on but empty", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} visible message="  " />);
      expect(closing(container)).toBeNull();
    });

    it("reads an absent switch as on", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} visible={null} message="With love" />
      ));
      expect(closing(container)).toBeTruthy();
    });
  });

  describe("note + image together", () => {
    it("puts the image above the note, and pads the note's own block", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} imageUrl={IMG} message="See you there" />
      ));
      const section = closing(container) as HTMLElement;
      const img = section.querySelector("img") as HTMLElement;
      const note = section.querySelector("p") as HTMLElement;

      expect(img.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(note.dataset.hasImage).toBe("true");
      expect(section.className).not.toContain("px-6");
      expect((note.parentElement as HTMLElement).className).toContain("px-6");
      expect((note.parentElement as HTMLElement).className).toContain("py-16");
    });

    it("drops the band and keeps the note when the image fails to load", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} imageUrl={IMG} message="See you there" />
      ));
      const section = closing(container) as HTMLElement;
      fireEvent.error(section.querySelector("img") as HTMLImageElement);
      expect(section.querySelector("img")).toBeNull();
      expect(section.children).toHaveLength(1);
      expect((section.querySelector("p") as HTMLElement).dataset.hasImage).toBe("false");
    });

    it("drops a cropped band when its image fails to load", () => {
      const { container } = render(() => (
        <InviteClosing
          apiUrl={API}
          imageUrl={IMG}
          imageCrop={{ x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 }}
          message="See you there"
        />
      ));
      const section = closing(container) as HTMLElement;
      const probes = [...section.querySelectorAll<HTMLImageElement>("img[data-image-probe]")];
      expect(probes.map((p) => p.getAttribute("src"))).toEqual([
        `${API}${IMG}&variant=card`,
        `${API}${IMG}&variant=hero`,
      ]);
      expect(probes[0]!.getAttribute("srcset")).toBe(
        `${API}${IMG}&variant=card 1x, ${API}${IMG}&variant=hero 2x`,
      );
      fireEvent.error(probes[0]!);
      expect(section.querySelector("[aria-hidden='true'].md\\:hidden")).toBeNull();
      expect(wideCropLayer(section)).toBeNull();
      expect(section.children).toHaveLength(1);
      expect(section.querySelector("p")?.textContent).toBe("See you there");
    });

    it("tries a new closing image after the last one failed to load", () => {
      const [imageUrl, setImageUrl] = createSignal(IMG);
      const { container } = render(() => (
        <InviteClosing apiUrl={API} imageUrl={imageUrl()} message="See you there" />
      ));
      fireEvent.error((closing(container) as HTMLElement).querySelector("img") as HTMLImageElement);
      expect((closing(container) as HTMLElement).querySelector("img")).toBeNull();

      setImageUrl(`${IMG}2`);
      flush();
      const img = (closing(container) as HTMLElement).querySelector("img") as HTMLImageElement;
      expect(img.getAttribute("src")).toBe(`${API}${IMG}2&variant=card`);
    });

    it("renders nothing when the image fails to load and there is no note", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} imageUrl={IMG} />);
      fireEvent.error((closing(container) as HTMLElement).querySelector("img") as HTMLImageElement);
      expect(closing(container)).toBeNull();
    });

    it("pads a note that has no image above it just the same", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} message="See you there" />);
      const note = (closing(container) as HTMLElement).querySelector("p") as HTMLElement;
      expect(note.dataset.hasImage).toBe("false");
      expect((note.parentElement as HTMLElement).className).toContain("py-16");
    });

    it("preserves the line breaks an organiser typed", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} message={"line one\nline two"} />
      ));
      const note = (closing(container) as HTMLElement).querySelector("p") as HTMLElement;
      expect(note.textContent).toBe("line one\nline two");
      expect(note.className).toContain("whitespace-pre-line");
    });

    it("trims surrounding whitespace off the note", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} message="  padded  " />);
      expect((closing(container) as HTMLElement).querySelector("p")?.textContent).toBe("padded");
    });
  });

  describe("image rendering (the closing hero band)", () => {
    it("resolves the path against the API origin and names a bounded variant", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} imageUrl={IMG} />);
      const img = (closing(container) as HTMLElement).querySelector("img") as HTMLImageElement;

      expect(img.getAttribute("src")).toBe(`${API}${IMG}&variant=card`);
      expect(img.getAttribute("srcset")).toContain("variant=card 800w");
      expect(img.getAttribute("srcset")).toContain("variant=hero 1600w");
      expect(img.getAttribute("sizes")).toBe("100vw");
      expect(img.getAttribute("loading")).toBe("lazy");
      expect(img.getAttribute("decoding")).toBe("async");
      expect(img.getAttribute("alt")).toBe("");
    });

    it("spans the full width and keeps an uncropped image's own proportions", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} imageUrl={IMG} />);
      const img = (closing(container) as HTMLElement).querySelector("img") as HTMLImageElement;

      expect(img.className).toContain("w-full");
      expect(img.className).not.toContain("rounded");
      expect(img.className).toContain("h-auto");
      expect(img.className).toContain("max-h-[85dvh]");
      expect(img.className).toContain("object-cover");
      const shape = readAspectRatio(img.style.getPropertyValue("aspect-ratio"));
      expect(shape.auto).toBe(true);
      expect(shape.ratio).toBeCloseTo(16 / 9, 4);
    });

    it("publishes the crop the organiser framed — exact region, exact shape", () => {
      const { container } = render(() => (
        <InviteClosing
          apiUrl={API}
          imageUrl={IMG}
          imageCrop={{ x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 }}
        />
      ));
      const section = closing(container) as HTMLElement;

      expect(section.querySelector("img:not([data-image-probe])")).toBeNull();
      const layer = wideCropLayer(section) as HTMLElement;
      expect(layer).toBeTruthy();
      expect(layer.style.getPropertyValue("background-image")).toContain(`${API}${IMG}`);
      expect(readBackgroundSize(layer.style.getPropertyValue("background-size"))).toEqual({
        width: 200,
        height: "auto",
      });
      expect(readAspectRatio(layer.style.getPropertyValue("aspect-ratio"))).toEqual({
        auto: false,
        ratio: 2,
      });
      expect(layer.className).toContain("w-full");
      expect(layer.style.getPropertyValue("max-height")).toBe("");
    });

    it("splits the crop layer into a narrow and a wide element, one hidden at a time", () => {
      const { container } = render(() => (
        <InviteClosing
          apiUrl={API}
          imageUrl={IMG}
          imageCrop={{ x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 }}
        />
      ));
      const section = closing(container) as HTMLElement;

      const narrow = section.querySelector("[aria-hidden='true'].md\\:hidden") as HTMLElement;
      expect(narrow).toBeTruthy();
      expect(readBackgroundSize(narrow.style.getPropertyValue("background-size"))).toEqual({
        width: 200,
        height: "auto",
      });
      expect(readAspectRatio(narrow.style.getPropertyValue("aspect-ratio"))).toEqual({
        auto: false,
        ratio: 2,
      });

      const wide = wideCropLayer(section) as HTMLElement;
      expect(wide.style.getPropertyValue("background-image")).toContain("variant=hero");
      expect(wide.style.getPropertyValue("background-image")).not.toContain("image-set");
    });

    it("asks for the hero width, the one an edge-to-edge band actually needs", () => {
      const { container } = render(() => (
        <InviteClosing
          apiUrl={API}
          imageUrl={IMG}
          imageCrop={{ x: 0, y: 0, w: 0.9, h: 0.9, natW: 1000, natH: 1000 }}
        />
      ));
      const layer = wideCropLayer(closing(container) as HTMLElement) as HTMLElement;
      expect(layer.style.getPropertyValue("background-image")).toContain("variant=hero");
    });

    it("bounds a tall crop by WIDTH, so the framing is never clipped", () => {
      const { container } = render(() => (
        <InviteClosing
          apiUrl={API}
          imageUrl={IMG}
          imageCrop={{ x: 0, y: 0, w: 0.4, h: 0.5, natW: 1000, natH: 1000 }}
        />
      ));
      const layer = wideCropLayer(closing(container) as HTMLElement) as HTMLElement;

      expect(bandMaxWidth(0.8)).toBe(`calc(${BAND_MAX_HEIGHT} * 0.8)`);
      expect(layer.style.getPropertyValue("max-width")).toMatch(/^calc\(.*dvh.*\)$/);
      expect(layer.style.getPropertyValue("max-height")).toBe("");
      expect(layer.className).toContain("mx-auto");
    });

    it("keeps the screen-height bound and its class literal in step", () => {
      expect(BAND_IMG_CLASS).toContain(`max-h-[${BAND_MAX_HEIGHT}]`);
    });

    it("falls back to the plain image when a crop is present but unusable", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={{ x: 0, y: 0, w: 1, h: 1 }} />
      ));
      const section = closing(container) as HTMLElement;
      const img = section.querySelector("img") as HTMLImageElement;

      expect(section.querySelector("[aria-hidden='true']")).toBeNull();
      expect(img).toBeTruthy();
      const shape = readAspectRatio(img.style.getPropertyValue("aspect-ratio"));
      expect(shape.auto).toBe(true);
      expect(shape.ratio).toBeCloseTo(16 / 9, 4);
    });

    it("falls back to the editor's 16:9 frame for a legacy crop with no dims", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={{ x: 0, y: 0, w: 0.5, h: 0.5 }} />
      ));
      const layer = wideCropLayer(closing(container) as HTMLElement) as HTMLElement;
      const shape = readAspectRatio(layer.style.getPropertyValue("aspect-ratio"));
      expect(shape.auto).toBe(false);
      expect(shape.ratio).toBeCloseTo(16 / 9, 4);
    });
  });

  describe("the events-column cap", () => {
    const bandBox = (el: HTMLElement) =>
      el.querySelector("[data-invite-closing] > div") as HTMLElement;

    it("narrows the band-width property at 2xl to the pack's column", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} imageUrl={IMG} bandCap="column-xl" />
      ));
      const section = closing(container) as HTMLElement;
      expect(section.className).toContain("[--invite-band-width:100vw]");
      expect(section.className).toContain("2xl:[--invite-band-width:var(--container-column-xl)]");
      expect(BAND_CAP_CLASS["column-2xl"]).toBe(
        "2xl:[--invite-band-width:var(--container-column-2xl)]",
      );
    });

    it("keeps the pixel caps `sizes` reports in step with the column tokens", () => {
      const css = readFileSync(join(import.meta.dirname, "../../src/styles/global.css"), "utf8");
      for (const [cap, px] of Object.entries(BAND_CAP_PX)) {
        const token = `--container-${cap}`;
        const declared = new RegExp(`${token}:\\s*([^;]+);`).exec(css);
        expect(declared, `${token} is not declared in global.css`).not.toBeNull();
        expect(declared![1].trim()).toBe(px);
      }
    });

    it("stays edge to edge at every width when no column is named", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} imageUrl={IMG} />);
      const section = closing(container) as HTMLElement;
      expect(section.className).toContain("[--invite-band-width:100vw]");
      expect(section.className).not.toContain("2xl:[--invite-band-width");
    });

    it("puts both image paths in one box that reads the property", () => {
      for (const crop of [undefined, { x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 }]) {
        cleanup();
        const { container } = render(() => (
          <InviteClosing apiUrl={API} imageUrl={IMG} imageCrop={crop} bandCap="column-2xl" />
        ));
        const box = bandBox(container);
        expect(box.style.getPropertyValue("max-width")).toBe("var(--invite-band-width)");
        expect(box.className).toContain("mx-auto");
        expect(box.className).toContain(BAND_WIDTH_TRANSITION_CLASS);
        expect(box.querySelector("img, [aria-hidden='true']")).toBeTruthy();
      }
    });

    it("tells the fetch where the band stops tracking the viewport", () => {
      const { container } = render(() => (
        <InviteClosing apiUrl={API} imageUrl={IMG} bandCap="column-xl" />
      ));
      const img = (closing(container) as HTMLElement).querySelector("img") as HTMLImageElement;
      expect(img.getAttribute("sizes")).toBe("(min-width: 96rem) 640px, 100vw");
    });
  });

  describe("surface", () => {
    it("paints the section background from the tone vars it is handed", () => {
      const { container } = render(() => (
        <InviteClosing
          apiUrl={API}
          message="See you there"
          themeVars={{ "--invite-section-bg": "var(--color-surface-raised)" }}
        />
      ));
      const section = closing(container) as HTMLElement;
      expect(section.style.getPropertyValue("--invite-section-bg")).toBe(
        "var(--color-surface-raised)",
      );
      expect(section.style.getPropertyValue("background-color")).toBe("var(--invite-section-bg)");
    });

    it("reserves a size for the band it defers painting", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} imageUrl={IMG} />);
      const section = closing(container) as HTMLElement;

      expect(section.className).toContain("[content-visibility:auto]");
      expect(section.style.getPropertyValue("contain-intrinsic-size")).toBe(
        `auto calc(var(--invite-band-width) / ${16 / 9} + 24rem)`,
      );
      expect(section.className).toContain("[--invite-band-width:100vw]");
    });

    it("reserves only the note's own height when there is no band", () => {
      const { container } = render(() => <InviteClosing apiUrl={API} message="See you there" />);
      const section = closing(container) as HTMLElement;
      expect(section.style.getPropertyValue("contain-intrinsic-size")).toBe("auto 24rem");
    });
  });
});
