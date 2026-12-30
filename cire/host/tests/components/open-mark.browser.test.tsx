import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import { createPick, PickRow } from "../../src/components/Bench";
import VendorTile from "../../src/components/VendorTile";
import type { VendorRow } from "../../src/lib/vendors-store";

const VENDOR: VendorRow = {
  id: "ven_1",
  weddingId: "wed_a",
  directoryVendorId: null,
  name: "Bower & Bloom",
  category: "florist",
  status: "researching",
  contactName: null,
  email: null,
  phone: null,
  notes: null,
  quotedMinor: null,
  sortOrder: 0,
  createdAt: 0,
  updatedAt: 0,
};

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ forcedColors: "none" });
});

function draw() {
  render(() => {
    const pick = createPick();
    return (
      <div class="@container/panel">
        <ul class="overflow-clip">
          <PickRow id="row" name="Catering" pick={pick} />
          <PickRow id="other" name="Flowers" pick={pick} />
        </ul>
        <ul class="flex overflow-clip">
          <VendorTile
            vendor={VENDOR}
            pick={pick}
            money={null}
            estimateMinor={null}
            canEdit={false}
            onQuote={() => {}}
            onBook={() => {}}
          />
        </ul>
      </div>
    );
  });
}

const marked = (name: string) => {
  let el: Element | null = screen.getByRole("button", { name });
  while (el && getComputedStyle(el).outlineStyle !== "solid") el = el.parentElement;
  return el !== null;
};

describe("an open row of the Budget, the Checklist and My vendors", () => {
  it.each(["Catering", VENDOR.name])(
    "%s has an edge in forced colours, where its tint is gone",
    async (name) => {
      await commands.emulateMedia({ forcedColors: "active" });
      draw();
      expect(marked(name)).toBe(false);
      await userEvent.click(screen.getByRole("button", { name }));
      expect(marked(name)).toBe(true);
      expect(marked("Flowers")).toBe(false);
    },
  );

  it("has the tint alone in the portal's own colours", async () => {
    draw();
    await userEvent.click(screen.getByRole("button", { name: "Catering" }));
    expect(marked("Catering")).toBe(false);
  });
});
