import { cleanup, render, screen } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

import FramePicker from "../../../src/components/invite/FramePicker";

vi.mock("@cire/invite-frames", () => ({
  FRAMES: [
    { id: "classic", name: "Classic", tier: "free" },
    { id: "gala", name: "Gala", tier: "free" },
    { id: "atelier", name: "Atelier", tier: "free" },
  ],
  DEFAULT_FRAME_ID: "classic",
}));

afterEach(cleanup);

function renderPicker(currentId: string) {
  render(() => (
    <FramePicker
      entitlements={[]}
      currentId={currentId}
      saving={false}
      onSelect={() => {}}
      previewHref={(id) => `https://invites.example/preview?frame=${id}`}
    />
  ));
  return screen.getAllByRole("radio");
}

describe("FramePicker tab stop", () => {
  it("makes the stored frame the one tab stop", () => {
    const radios = renderPicker("gala");
    const tabbable = radios.filter((r) => r.tabIndex === 0);
    expect(tabbable.map((r) => r.textContent)).toEqual([expect.stringContaining("Gala")]);
    expect(radios.filter((r) => r.tabIndex !== 0).every((r) => r.tabIndex === -1)).toBe(true);
  });

  it("falls back to the first card when the stored frame is not in this build", () => {
    const radios = renderPicker("from-a-newer-build");
    const tabbable = radios.filter((r) => r.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]).toBe(radios[0]);
  });
});

describe("FramePicker preview links", () => {
  it("names each link for its frame and says it opens in a new tab", () => {
    renderPicker("classic");
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAccessibleName("Preview live Classic (opens in a new tab)");
    expect(links[1]).toHaveAccessibleName("Preview live Gala (opens in a new tab)");
    expect(links[2]).toHaveAccessibleName("Preview live Atelier (opens in a new tab)");
  });
});
