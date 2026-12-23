import { derivePalette, PALETTE_PRESETS } from "@cire/theme";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import "../../../src/styles/global.css";
import classic from "../../../src/components/invite/frames/classic/preview";
import { SectionSample } from "../../../src/components/invite/previews";
import PaletteField from "../../../src/components/PaletteField";

function paint(value: string): string {
  const probe = document.createElement("div");
  probe.style.color = value;
  document.body.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved;
}

function respondChip(within: HTMLElement): HTMLElement {
  return [...within.querySelectorAll("span")].find((s) => s.textContent?.trim() === "Respond")!;
}

afterEach(() => cleanup());

describe.each(["chapel", "garden"] as const)("on the %s scheme", (preset) => {
  const tokens = derivePalette(PALETTE_PRESETS[preset]);

  it("the colour-scheme preview paints the guest's gold button", () => {
    render(() => <PaletteField value={{ preset, seeds: {} }} onChange={() => {}} />);
    const chip = getComputedStyle(
      respondChip(screen.getByRole("figure", { name: "Colour scheme preview" })),
    );
    expect(chip.backgroundColor).toBe(paint(tokens["--color-gold"]));
    expect(chip.color).toBe(paint(tokens["--color-on-gold"]));
  });

  it("the events-section sample paints the guest's gold button", () => {
    const { container } = render(() => (
      <div style={tokens}>
        <SectionSample
          frame={classic}
          surface="var(--color-bg)"
          heading="Your Events"
          body="Your events."
          card={{ name: "Ceremony", meta: "Saturday, 4pm" }}
        />
      </div>
    ));
    const chip = getComputedStyle(respondChip(container));
    expect(chip.backgroundColor).toBe(paint(tokens["--color-gold"]));
    expect(chip.color).toBe(paint(tokens["--color-on-gold"]));
  });
});
