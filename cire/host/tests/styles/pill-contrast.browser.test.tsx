import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import Button, { type ButtonVariant } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import "../../src/styles/global.css";
import { userEvent } from "vitest/browser";

const THEMES = ["dark", "light"] as const;

interface Case {
  readonly name: string;
  readonly variant: ButtonVariant;
  readonly pressed?: "true" | "false";
  readonly expanded?: boolean;
}

const CASES: readonly Case[] = [
  { name: "Call to action", variant: "cta" },
  { name: "Outline", variant: "outline" },
  { name: "Quiet", variant: "quiet" },
  { name: "Bar", variant: "bar" },
  { name: "Bar open", variant: "bar", expanded: true },
  { name: "Quiet danger", variant: "quietDanger" },
  { name: "Danger", variant: "danger" },
  { name: "Dashed", variant: "dashed" },
  { name: "Choice", variant: "choice", pressed: "false" },
  { name: "Choice chosen", variant: "choice", pressed: "true" },
  { name: "Glass", variant: "glass", pressed: "false" },
  { name: "Glass chosen", variant: "glass", pressed: "true" },
];

const GROUNDS = {
  page: (pills: JSX.Element) => <div class="bg-bg flex flex-wrap gap-2 p-4">{pills}</div>,
  card: (pills: JSX.Element) => (
    <div class={cardClass()}>
      <div class="flex flex-wrap gap-2">{pills}</div>
    </div>
  ),
  well: (pills: JSX.Element) => (
    <div class={cardClass({ fill: "well" })}>
      <div class="flex flex-wrap gap-2">{pills}</div>
    </div>
  ),
} as const;

const still = document.createElement("style");
still.textContent = "*,*::before,*::after{transition:none!important}";
beforeAll(() => {
  document.head.append(still);
});
afterAll(() => {
  still.remove();
});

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
    layers.unshift(getComputedStyle(node).backgroundColor);
  }
  const ground = getComputedStyle(document.documentElement).getPropertyValue("--bg");
  return composite([ground, ...layers]);
}

function ratioOf(pill: Element): number {
  const under = backdropOf(pill);
  return contrastRatio(composite([under, getComputedStyle(pill).color]), under)!;
}

describe("a grounded pill's word in this portal's palette", () => {
  for (const theme of THEMES) {
    for (const [groundName, wrap] of Object.entries(GROUNDS)) {
      it(`reads at ${WCAG_TEXT_MIN}:1 on the ${groundName}, at rest and under the pointer, ${theme}`, async () => {
        document.documentElement.dataset.theme = theme;
        render(() =>
          wrap(
            <>
              {CASES.map((c) => (
                <Button
                  variant={c.variant}
                  aria-pressed={c.pressed}
                  aria-expanded={c.expanded ? "true" : undefined}
                >
                  {c.name}
                </Button>
              ))}
            </>,
          ),
        );
        const short: string[] = [];
        for (const c of CASES) {
          const pill = screen.getByRole("button", { name: c.name });
          await userEvent.unhover(pill);
          const rest = ratioOf(pill);
          if (rest < WCAG_TEXT_MIN) short.push(`${c.name} at rest: ${rest.toFixed(2)}`);
          await userEvent.hover(pill);
          const hover = ratioOf(pill);
          if (hover < WCAG_TEXT_MIN) short.push(`${c.name} under the pointer: ${hover.toFixed(2)}`);
        }
        await userEvent.unhover(screen.getByRole("button", { name: CASES.at(-1)!.name }));
        expect(short).toEqual([]);
      });
    }
  }
});

describe("the pills an open row of a list holds", () => {
  for (const theme of THEMES) {
    for (const variant of ["outline", "quiet"] as const) {
      it(`${variant} reads at ${WCAG_TEXT_MIN}:1, at rest, under the pointer and in focus, ${theme}`, async () => {
        document.documentElement.dataset.theme = theme;
        render(() => (
          <div class={cardClass()}>
            <div class="bg-brand-wash p-4">
              <Button variant={variant} size="sm">
                Book
              </Button>
            </div>
          </div>
        ));
        const pill = screen.getByRole("button", { name: "Book" });
        await userEvent.unhover(pill);
        const rest = ratioOf(pill);
        await userEvent.hover(pill);
        const hover = ratioOf(pill);
        await userEvent.unhover(pill);
        await userEvent.keyboard("{Tab}");
        expect(document.activeElement).toBe(pill);
        const under = backdropOf(pill.parentElement!);
        const ring = contrastRatio(composite([under, getComputedStyle(pill).outlineColor]), under)!;
        expect([rest, hover, ratioOf(pill)].filter((ratio) => ratio < WCAG_TEXT_MIN)).toEqual([]);
        expect(ring).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

describe("an outline pill inside a tinted notice", () => {
  for (const theme of THEMES) {
    for (const tone of ["warn", "danger"] as const) {
      it(`reads at ${WCAG_TEXT_MIN}:1 on a ${tone} notice, at rest and under the pointer, ${theme}`, async () => {
        document.documentElement.dataset.theme = theme;
        render(() => (
          <div class="bg-bg p-4">
            <Notice tone={tone}>
              <Button variant="outline" size="sm">
                Edit events
              </Button>
            </Notice>
          </div>
        ));
        const pill = screen.getByRole("button", { name: "Edit events" });
        await userEvent.unhover(pill);
        const rest = ratioOf(pill);
        await userEvent.hover(pill);
        const hover = ratioOf(pill);
        await userEvent.unhover(pill);
        expect(rest).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
        expect(hover).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      });
    }
  }
});
