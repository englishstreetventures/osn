import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

import PreviewPane, { type PreviewPaneProps } from "../../../src/components/invite/PreviewPane";

vi.mock("../../../src/lib/api", async () => {
  const actual =
    await vi.importActual<typeof import("../../../src/lib/api")>("../../../src/lib/api");
  return { ...actual, apiUrl: (path: string) => `https://api.test${path}` };
});

const previewProps: PreviewPaneProps = {
  tokens: {},
  toneSurface: () => "var(--color-bg)",
  frame: "classic",
  hero: {
    state: "shown",
    imageUrl: null,
    crop: null,
    cropMobile: null,
    title: "Anita & Ben",
    heroBlur: 28,
    backdropOpacity: 0,
    backdropBlur: 0,
  },
  story: { state: "empty", eyebrow: "", heading: "", body: "" },
  welcome: { message: "" },
  events: { eyebrow: "", heading: "" },
  faq: { state: "empty", questions: [] },
  closing: { state: "empty", message: "", imageUrl: null, imageCrop: null },
};

afterEach(() => {
  cleanup();
});

const heroCropStyle = () =>
  screen
    .getByRole("figure", { name: "Invite preview" })
    .querySelector("div[style*='background-size']")
    ?.getAttribute("style");

describe("PreviewPane", () => {
  it("names the pack, falling back to the raw id for one this build doesn't carry", () => {
    render(() => <PreviewPane {...previewProps} frame="not-a-frame" />);
    expect(screen.getByTestId("preview-frame").textContent).toContain("not-a-frame");
    expect(screen.getByLabelText("Invite preview").querySelector(".text-center")).toBeTruthy();
  });

  it("names a catalog pack by its display name, not its id", () => {
    render(() => <PreviewPane {...previewProps} frame="gala" />);
    expect(screen.getByTestId("preview-frame").textContent).toContain("Gala frame");
  });

  it("names atelier by its display name and renders its arch preview", () => {
    render(() => <PreviewPane {...previewProps} frame="atelier" />);
    expect(screen.getByTestId("preview-frame").textContent).toContain("Atelier frame");
    expect(document.querySelector("[data-preview-arch]")).toBeTruthy();
  });

  it("frames the phone hero with the desktop crop when there is no phone crop", () => {
    render(() => (
      <PreviewPane
        {...previewProps}
        hero={{
          ...previewProps.hero,
          imageUrl: "/api/organiser/weddings/wed_1/invite/image/hero?v=1",
          crop: { x: 0.25, y: 0, w: 0.5, h: 1 },
        }}
      />
    ));
    const phone = screen.getByRole("button", { name: "Phone" });
    fireEvent.click(phone);

    expect(phone.getAttribute("aria-pressed")).toBe("true");
    expect(heroCropStyle()).toContain("background-size: 200.0000%");
  });

  it("frames the hero with the crop of the chosen device", () => {
    render(() => (
      <PreviewPane
        {...previewProps}
        hero={{
          ...previewProps.hero,
          imageUrl: "/api/organiser/weddings/wed_1/invite/image/hero?v=1",
          crop: { x: 0.25, y: 0, w: 0.5, h: 1 },
          cropMobile: { x: 0, y: 0, w: 0.25, h: 1 },
        }}
      />
    ));
    expect(heroCropStyle()).toContain("background-size: 200.0000%");

    const phone = screen.getByRole("button", { name: "Phone" });
    fireEvent.click(phone);
    expect(phone.getAttribute("aria-pressed")).toBe("true");
    expect(heroCropStyle()).toContain("background-size: 400.0000%");
  });

  it("labels a hidden section's placeholder by its reason", () => {
    render(() => <PreviewPane {...previewProps} story={{ ...previewProps.story, state: "off" }} />);
    const strips = [...document.querySelectorAll("[data-hidden-strip]")] as HTMLElement[];
    expect(strips.map((el) => [el.dataset.hiddenStrip, el.textContent])).toEqual([
      ["off", "Our Story — switched off"],
      ["empty", "FAQ — hidden until it has content"],
      ["empty", "Closing — hidden until it has content"],
    ]);
  });

  it("shows the FAQ header and its first questions once it has entries", () => {
    render(() => (
      <PreviewPane
        {...previewProps}
        faq={{ state: "shown", questions: ["Is there parking?", "Are children invited?"] }}
      />
    ));
    const figure = screen.getByRole("figure", { name: "Invite preview" });
    expect(figure.textContent).toContain("Good to Know");
    expect(figure.textContent).toContain("Questions & Answers");
    expect(figure.textContent).toContain("Is there parking? · Are children invited?");
    expect(document.querySelector("[data-hidden-strip]")?.textContent).not.toMatch(/^FAQ/);
  });

  it("labels a switched-off FAQ's placeholder", () => {
    render(() => (
      <PreviewPane {...previewProps} faq={{ state: "off", questions: ["Is there parking?"] }} />
    ));
    const strips = [...document.querySelectorAll("[data-hidden-strip]")].map(
      (el) => el.textContent,
    );
    expect(strips).toContain("FAQ — switched off");
    expect(screen.queryByText(/Is there parking/)).toBeNull();
  });
});
