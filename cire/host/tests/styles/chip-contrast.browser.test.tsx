import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cardClass } from "@cire/ui/card";
import { Chip, type ChipTone, type ChipTreatment, type ChipVariant } from "@shared/ui/ui/chip";
import type { JSX } from "@solidjs/web";
import { cleanup, render } from "@tools/solid-testing";

import "../../src/styles/global.css";
import { afterEach, describe, expect, it } from "vitest";

const THEMES = ["light", "dark"] as const;
const TONES = [
  "neutral",
  "success",
  "pending",
  "accent",
  "danger",
] as const satisfies readonly ChipTone[];
const VARIANTS = ["filled", "outline"] as const satisfies readonly ChipVariant[];
const TREATMENTS = ["caps", "tag"] as const satisfies readonly ChipTreatment[];

interface Ground {
  wrap: (chip: JSX.Element) => JSX.Element;
  tones: readonly ChipTone[];
}

const GROUNDS = {
  page: { wrap: (chip) => <div>{chip}</div>, tones: TONES },
  card: { wrap: (chip) => <div class={cardClass()}>{chip}</div>, tones: TONES },
  "coming-up row": {
    wrap: (chip) => <div class="bg-gold/8">{chip}</div>,
    tones: ["accent", "pending", "neutral"],
  },
} as const satisfies Record<string, Ground>;

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

function composite(layers: readonly string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function backdropOf(element: Element): string {
  const layers: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    layers.push(getComputedStyle(node).backgroundColor);
  }
  const ground = getComputedStyle(document.documentElement).getPropertyValue("--bg");
  return composite([ground, ...layers.toReversed()]);
}

function ratioOf(chip: Element): number {
  const under = backdropOf(chip);
  return contrastRatio(composite([under, getComputedStyle(chip).color]), under)!;
}

describe("Chip contrast on cire's grounds", () => {
  for (const theme of THEMES) {
    for (const [groundName, { wrap, tones }] of Object.entries(GROUNDS)) {
      it(`holds every chip's word to ${WCAG_TEXT_MIN}:1 on the ${groundName}, ${theme}`, () => {
        document.documentElement.dataset.theme = theme;
        const short: string[] = [];
        for (const tone of tones) {
          for (const variant of VARIANTS) {
            for (const treatment of TREATMENTS) {
              const { container, unmount } = render(() =>
                wrap(
                  <Chip tone={tone} variant={variant} treatment={treatment}>
                    Word
                  </Chip>,
                ),
              );
              const ratio = ratioOf(container.firstElementChild!.firstElementChild!);
              if (ratio < WCAG_TEXT_MIN) {
                short.push(`${tone} ${variant} ${treatment}: ${ratio.toFixed(2)}`);
              }
              unmount();
            }
          }
        }
        expect(short).toEqual([]);
      });
    }
  }
});
