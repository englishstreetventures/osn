import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch: vi.fn() }) }));
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    apiUrl: (path: string) => `https://api.test${path}`,
    isAuthExpired: () => false,
    redirectToLogin: () => {},
  };
});

import ImportPanel from "../../src/components/ImportPanel";
import { resetImportHelpSeen } from "../../src/lib/import-help";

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

function ratioOn(element: Element): number {
  return contrastRatio(paintedInk(element), paintedBackdrop(element))!;
}

const mandatoryChip = () =>
  [...document.querySelectorAll("code")].find((c) =>
    (c.textContent ?? "").startsWith("Event Name"),
  )!;

const optionalChip = () =>
  [...document.querySelectorAll("code")].find((c) => (c.textContent ?? "").trim() === "Location")!;

function keyframeRule(name: string): CSSKeyframesRule | undefined {
  const rules = [...document.styleSheets].flatMap((sheet) => Array.from(sheet.cssRules));
  return rules.find(
    (rule): rule is CSSKeyframesRule => rule instanceof CSSKeyframesRule && rule.name === name,
  );
}

const helpDisclosure = () =>
  [...document.querySelectorAll("details")].find((d) =>
    /csv format/i.test(d.querySelector("summary")?.textContent ?? ""),
  )!;

const helpGlow = () => helpDisclosure().parentElement!;

beforeEach(() => {
  resetImportHelpSeen();
});

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ colorScheme: "no-preference", reducedMotion: "no-preference" });
});

describe("ImportPanel — mandatory column chips, as painted", () => {
  for (const scheme of ["dark", "light"] as const) {
    it(`puts the mandatory chip's ink over 4.5:1 in the ${scheme} ramp`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      render(() => <ImportPanel weddingId="wed_a" kind="events" />);

      const ratio = ratioOn(mandatoryChip());
      expect(ratio, `mandatory chip ink measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
    });

    it(`keeps the optional chip readable too in the ${scheme} ramp`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      render(() => <ImportPanel weddingId="wed_a" kind="events" />);

      const ratio = ratioOn(optionalChip());
      expect(ratio, `optional chip ink measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
    });
  }

  it("distinguishes mandatory from optional by more than a colour swap", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    const mandatory = mandatoryChip();
    const optional = optionalChip();

    expect(getComputedStyle(mandatory).color).not.toBe(getComputedStyle(optional).color);
    expect(paintedBackdrop(mandatory)).not.toBe(paintedBackdrop(optional));
    expect(mandatory.textContent).toContain("*");
    expect(optional.textContent).not.toContain("*");
  });

  it("edges the mandatory chip differently from an optional one", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    const mandatory = getComputedStyle(mandatoryChip());
    const optional = getComputedStyle(optionalChip());
    expect(Number.parseFloat(mandatory.borderTopWidth)).toBeGreaterThan(0);
    expect(mandatory.borderTopColor).not.toBe(optional.borderTopColor);
  });
});

describe("ImportPanel — the first-run glow, as animated", () => {
  it("runs a real, finite animation on the guide's first appearance", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    const ring = getComputedStyle(helpGlow(), "::after");

    expect(ring.animationName).toBe("attention-glow");
    expect(Number.parseFloat(ring.animationDuration)).toBeGreaterThan(0);
    expect(ring.animationIterationCount).toBe("3");
  });

  it("animates opacity ONLY — the property the compositor can take", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    const keyframes = keyframeRule("attention-glow")!;
    expect(keyframes).toBeTruthy();
    expect(keyframes.cssText).toContain("opacity");
    expect(keyframes.cssText).not.toContain("box-shadow");

    const ring = getComputedStyle(helpGlow(), "::after");
    expect(ring.position).toBe("absolute");
    expect(ring.pointerEvents).toBe("none");
  });

  it("emits a shadow rather than a border or an outline", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    expect(getComputedStyle(helpGlow()).outlineStyle).toBe("none");
    const ring = getComputedStyle(helpGlow(), "::after");
    expect(ring.boxShadow).not.toBe("none");
    expect(Number.parseFloat(ring.borderTopWidth)).toBe(0);
    expect(ring.borderTopLeftRadius).toBe("16px");
  });

  it("is silenced by prefers-reduced-motion", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    const ring = getComputedStyle(helpGlow(), "::after");

    expect(Number.parseFloat(ring.animationDuration)).toBeLessThan(0.001);
    expect(ring.animationIterationCount).toBe("1");
    expect(helpDisclosure().open).toBe(true);
  });

  it("does not glow once the guide has been met", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    cleanup();
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    const ring = getComputedStyle(helpGlow(), "::after");
    expect(ring.animationName).toBe("none");
    expect(ring.content).toBe("none");
  });
});
