import { cleanup, render, screen } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

import atelier from "../../../src/components/invite/frames/atelier/preview";
import classic from "../../../src/components/invite/frames/classic/preview";
import gala from "../../../src/components/invite/frames/gala/preview";
import PreviewPane, { type PreviewPaneProps } from "../../../src/components/invite/PreviewPane";

vi.mock("../../../src/lib/api", async () => {
  const actual =
    await vi.importActual<typeof import("../../../src/lib/api")>("../../../src/lib/api");
  return { ...actual, apiUrl: (path: string) => `https://api.test${path}` };
});

const previewProps: PreviewPaneProps = {
  tokens: {},
  toneSurface: () => "var(--color-bg)",
  frame: { id: "classic", preview: classic },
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

describe("PreviewPane", () => {
  it("names the pack, falling back to the raw id for one this build doesn't carry", () => {
    render(() => <PreviewPane {...previewProps} frame={{ id: "not-a-frame", preview: classic }} />);
    expect(screen.getByTestId("preview-frame").textContent).toContain("not-a-frame");
    expect(screen.getByLabelText("Invite preview").querySelector(".text-center")).toBeTruthy();
  });

  it("names a catalog pack by its display name, not its id", () => {
    render(() => <PreviewPane {...previewProps} frame={{ id: "gala", preview: gala }} />);
    expect(screen.getByTestId("preview-frame").textContent).toContain("Gala frame");
  });

  it("names atelier by its display name and renders its arch preview", () => {
    render(() => <PreviewPane {...previewProps} frame={{ id: "atelier", preview: atelier }} />);
    expect(screen.getByTestId("preview-frame").textContent).toContain("Atelier frame");
    expect(document.querySelector("[data-preview-arch]")).toBeTruthy();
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
