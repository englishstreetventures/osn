import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cardClass } from "@cire/ui/card";
import Note from "@cire/ui/note";
import { Notice, type NoticeSize, type NoticeTone } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { cleanup, render } from "@tools/solid-testing";

import "../../src/styles/global.css";
import { afterEach, describe, expect, it } from "vitest";

const THEMES = ["light", "dark"] as const;
const TONES = [
  "danger",
  "warn",
  "success",
  "info",
  "accent",
] as const satisfies readonly NoticeTone[];
const SIZES = ["inline", "sm", "md"] as const satisfies readonly NoticeSize[];

const GROUNDS = {
  page: (n: JSX.Element) => <div>{n}</div>,
  "card wash": (n: JSX.Element) => <div class={cardClass()}>{n}</div>,
  "opaque card": (n: JSX.Element) => <div class={cardClass({ fill: "opaque" })}>{n}</div>,
  "card well": (n: JSX.Element) => <div class={cardClass({ fill: "well" })}>{n}</div>,
  "raised surface": (n: JSX.Element) => <div class="bg-surface-raised">{n}</div>,
  "coming-up row": (n: JSX.Element) => <div class="bg-gold/8">{n}</div>,
  "open card": (n: JSX.Element) => <div class="bg-brand-wash">{n}</div>,
} as const satisfies Record<string, (n: JSX.Element) => JSX.Element>;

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

function ratioOf(box: Element): number {
  const layers: string[] = [];
  for (let node: Element | null = box; node; node = node.parentElement) {
    layers.push(getComputedStyle(node).backgroundColor);
  }
  const ground = getComputedStyle(document.documentElement).getPropertyValue("--bg");
  const under = composite([ground, ...layers.toReversed()]);
  return contrastRatio(composite([under, getComputedStyle(box).color]), under)!;
}

describe("Notice and Note contrast on cire's grounds", () => {
  for (const theme of THEMES) {
    for (const [groundName, wrap] of Object.entries(GROUNDS)) {
      it(`holds every notice's words to ${WCAG_TEXT_MIN}:1 on the ${groundName}, ${theme}`, () => {
        document.documentElement.dataset.theme = theme;
        const short: string[] = [];
        const measure = (name: string, node: () => JSX.Element) => {
          const { container, unmount } = render(() => wrap(node()));
          const ratio = ratioOf(container.firstElementChild!.firstElementChild!);
          if (ratio < WCAG_TEXT_MIN) short.push(`${name}: ${ratio.toFixed(2)}`);
          unmount();
        };
        for (const size of SIZES) {
          for (const tone of TONES) {
            measure(`${tone} ${size}`, () => (
              <Notice tone={tone} size={size}>
                Words
              </Notice>
            ));
          }
          measure(`Note ${size}`, () => <Note size={size}>Words</Note>);
        }
        expect(short).toEqual([]);
      });
    }
  }

  it("holds the gold note at 4.5:1 on the receded ground in light", () => {
    document.documentElement.dataset.theme = "light";
    const { container } = render(() => (
      <div class="bg-bg-deep">
        <Note>Words</Note>
      </div>
    ));
    expect(ratioOf(container.firstElementChild!.firstElementChild!)).toBeGreaterThanOrEqual(
      WCAG_TEXT_MIN,
    );
  });
  for (const theme of THEMES) {
    it(`holds an inline danger line at ${WCAG_TEXT_MIN}:1 in a danger-tinted confirmation, ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      const { container } = render(() => (
        <div class={cardClass()}>
          <div class="bg-error/5">
            <Notice tone="danger" size="inline">
              Words
            </Notice>
          </div>
        </div>
      ));
      const line = container.firstElementChild!.firstElementChild!.firstElementChild!;
      expect(ratioOf(line)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    });
  }
});
