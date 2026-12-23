import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";

import "../../../src/styles/global.css";

vi.mock("@cire/invite-frames", () => ({
  FRAMES: [
    { id: "classic", name: "Classic", tier: "free" },
    { id: "gala", name: "Gala", tier: "free" },
    { id: "atelier", name: "Atelier", tier: "free" },
  ],
  DEFAULT_FRAME_ID: "classic",
}));

import FramePicker from "../../../src/components/invite/FramePicker";

function paintedBackdrop(element: Element): string {
  const layers: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") layers.push(bg);
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers.toReversed()) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function paintedInk(element: Element): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = paintedBackdrop(element);
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = getComputedStyle(element).color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

const ratioOn = (element: Element) => contrastRatio(paintedInk(element), paintedBackdrop(element))!;

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ colorScheme: "no-preference" });
});

describe("FramePicker small text, as painted", () => {
  for (const scheme of ["dark", "light"] as const) {
    it(`keeps Current, Preview live and the note at 4.5:1 or more, ${scheme}`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      render(() => (
        <FramePicker
          entitlements={[]}
          currentId="classic"
          saving={false}
          onSelect={() => {}}
          previewHref={(id) => `https://invites.example/preview?frame=${id}`}
        />
      ));
      const targets: [string, Element][] = [
        ["Current", screen.getByText("Current")],
        ["Preview live", screen.getAllByText("Preview live")[0]!],
        ["note", screen.getByText(/Saved instantly/)],
      ];
      for (const [what, el] of targets) {
        const ratio = ratioOn(el);
        expect(ratio, `${what} measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          WCAG_TEXT_MIN,
        );
      }
    });
  }
});
