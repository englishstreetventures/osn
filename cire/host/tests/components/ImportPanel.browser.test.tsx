import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render } from "@tools/solid-testing";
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

import { DeletionCheck, PlanCounts } from "../../src/components/ChangePreview";
import ImportPanel from "../../src/components/ImportPanel";
import { resetImportHelpSeen } from "../../src/lib/import-help";
import { setBrowserText } from "../test-support/browser-text";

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
  await setBrowserText(16);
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

describe("the diff counts, as laid out", () => {
  const rows = (n: number) => Array.from({ length: n }, () => ({}));
  const plan = {
    eventCreates: [],
    eventUpdates: [],
    eventRemoves: rows(200),
    familyCreates: [],
    familyRemoves: rows(5000),
    guestCreates: [],
    guestUpdates: rows(12),
    guestRemoves: rows(5000),
    eventLinkCreates: rows(9000),
    eventLinkRemoves: [],
    warnings: [],
  };
  const shown = (width: number) => {
    const { container } = render(() => (
      <div style={{ width: `${width}px` }}>
        <PlanCounts plan={plan} invitationRemoves={9000} />
      </div>
    ));
    return container.firstElementChild as HTMLElement;
  };

  it.each([280, 326, 415])(
    "shows every deleted count inside a %dpx box, as lines",
    async (width) => {
      const box = shown(width);
      await expect.poll(() => box.querySelectorAll("li").length).toBe(4);
      expect(box.querySelector("table")).toBeNull();
      const lines = [...box.querySelectorAll("li")].map((li) => li.textContent);
      expect(lines).toEqual([
        "events: 0 added, 0 changed, 200 deleted",
        "households: 0 added, 0 changed, 5000 deleted",
        "guests: 0 added, 12 changed, 5000 deleted",
        "invitations: 9000 added, 0 changed, 9000 deleted",
      ]);
      expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    },
  );

  it("shows them as lines in a 500px box at 24px text, where the table needs 624px", async () => {
    await setBrowserText(24);
    const box = shown(500);
    await expect.poll(() => box.querySelectorAll("li").length).toBe(4);
    expect(box.querySelector("table")).toBeNull();
  });

  it("changes between the two as the box is resized", async () => {
    const box = shown(900);
    await expect.poll(() => box.querySelector("table")).not.toBeNull();
    box.style.width = "326px";
    await expect.poll(() => box.querySelectorAll("li").length).toBe(4);
    expect(box.querySelector("table")).toBeNull();
    box.style.width = "900px";
    await expect.poll(() => box.querySelector("table")).not.toBeNull();
    expect(box.querySelector("li")).toBeNull();
  });

  it.each([416, 900])("shows them in a table that does not scroll in a %dpx box", async (width) => {
    const box = shown(width);
    await expect.poll(() => box.querySelector("table")).not.toBeNull();
    expect(box.querySelector("li")).toBeNull();
    const scroller = box.querySelector("table")!.parentElement!;
    expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth);
    const edge = box.getBoundingClientRect().right;
    for (const row of box.querySelectorAll("tr")) {
      expect(row.lastElementChild!.getBoundingClientRect().right).toBeLessThanOrEqual(edge + 0.5);
    }
  });
});

describe("the sentences of a deletion, as laid out", () => {
  const sentences = (events: number, households: number) => {
    render(() => (
      <DeletionCheck clears={{ events, households }} checked={false} onChange={() => {}} />
    ));
    return [...document.querySelectorAll("span")]
      .filter((span) => span.textContent?.startsWith("This deletes "))
      .map((span) => {
        const { top, bottom } = span.getBoundingClientRect();
        return { top, bottom, above: Number.parseFloat(getComputedStyle(span).marginTop) };
      });
  };

  it("stand on lines of their own, a gap apart", () => {
    const [events, households] = sentences(1, 3);
    expect(households!.top - events!.bottom).toBeCloseTo(8, 0);
  });

  it("leave no gap above one that stands alone", () => {
    expect(sentences(0, 3).map((s) => s.above)).toEqual([0]);
  });
});
