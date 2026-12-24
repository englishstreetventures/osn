import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

import TopBar from "../../src/components/TopBar";
import { setBrowserText } from "../test-support/browser-text";
import { useFallbackFonts } from "../test-support/fonts";

const SESSION = {
  osnProfileId: "usr_fixture",
  displayName: "Acme Florals",
  handle: "acme",
  email: "hello@acme.test",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00.000Z",
} as const;

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-theme");
});

function mountBar() {
  return render(() => (
    <div class="@container/frame">
      <TopBar
        session={SESSION}
        view="listings"
        onView={() => {}}
        onHome={() => {}}
        onSignOut={() => {}}
      />
    </div>
  ));
}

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

function groundsUnder(el: Element, bar: Element): string[] {
  const probe = document.createElement("style");
  probe.textContent = "header, header * { pointer-events: auto !important; }";
  document.head.append(probe);
  const box = el.getBoundingClientRect();
  const stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  probe.remove();
  const from = stack.findIndex((node) => node === el || el.contains(node));
  const grounds: string[] = [];
  for (const node of stack.slice(from)) {
    if (bar.contains(node)) grounds.unshift(getComputedStyle(node).backgroundColor);
  }
  return grounds;
}

function painted(token: string): string {
  const probe = document.createElement("span");
  probe.style.color = `var(${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

const ORNAMENT_MIN = 3;
const MARK = "button[aria-label^='Cire — '] > span";

function readings(bar: Element, content: string) {
  const faint = painted("--text-faint");
  return [...bar.querySelectorAll("*")]
    .filter((el) => {
      const own = [...el.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== "",
      );
      const box = el.getBoundingClientRect();
      const drawn = own || el.matches(MARK);
      return drawn && el.checkVisibility() && box.width > 1 && box.height > 1;
    })
    .map((el) => {
      const grounds = groundsUnder(el, bar);
      const under = composite([content, ...grounds]);
      const ink = getComputedStyle(el).color;
      const ratio = contrastRatio(composite([under, ink]), under)!;
      const floor = ink === faint ? ORNAMENT_MIN : WCAG_TEXT_MIN;
      return {
        line: `${el.textContent!.trim() || "mark"}: ${ratio.toFixed(2)} (${floor}:1)`,
        ratio,
        floor,
      };
    });
}

describe("the vendor top bar", () => {
  for (const width of [320, 390]) {
    it(`keeps its row inside a ${width}px screen`, async () => {
      await page.viewport(width, 700);
      useFallbackFonts();
      render(() => (
        <div class="@container/frame">
          <TopBar
            session={SESSION}
            view="listings"
            onView={() => {}}
            onHome={() => {}}
            onSignOut={() => {}}
          />
        </div>
      ));
      await document.fonts.ready;
      const row = screen.getByRole("button", { name: "Cire — your listings" }).parentElement!;
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
      const trigger = screen.getByRole("button", { name: "Account menu" });
      expect(trigger.getBoundingClientRect().right).toBeLessThanOrEqual(width);
    });
  }

  it("keeps the account menu on a 390px screen, and both views in reach, at a 32px text size", async () => {
    await page.viewport(390, 700);
    await setBrowserText(32);
    try {
      await expect.poll(() => getComputedStyle(document.documentElement).fontSize).toBe("32px");
      useFallbackFonts();
      mountBar();
      await document.fonts.ready;
      const row = screen.getByRole("button", { name: "Cire — your listings" }).parentElement!;
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
      const trigger = screen.getByRole("button", { name: "Account menu" }).getBoundingClientRect();
      expect(trigger.right).toBeLessThanOrEqual(390);
      const enquiries = screen.getByRole("button", { name: "Enquiries" });
      const strip = enquiries.closest("[class*='overflow-x-auto']")!.getBoundingClientRect();
      expect(strip.width, "the strip shows most of a view's word").toBeGreaterThanOrEqual(150);
      enquiries.scrollIntoView({ inline: "nearest" });
      expect(enquiries.getBoundingClientRect().right).toBeLessThanOrEqual(trigger.left);
      expect(document.scrollingElement!.scrollLeft).toBe(0);
    } finally {
      await setBrowserText(16);
    }
  });
});

describe("the vendor top bar's words, over what scrolls beneath it", () => {
  const CONTENT = { black: "rgb(0, 0, 0)", white: "rgb(255, 255, 255)" } as const;
  for (const theme of ["light", "dark"] as const) {
    for (const [content, colour] of Object.entries(CONTENT)) {
      it(`read 4.5:1 or more over ${content} in the ${theme} theme`, async () => {
        await page.viewport(1280, 800);
        document.documentElement.setAttribute("data-theme", theme);
        const { container } = mountBar();
        const measured = readings(container.querySelector("header")!, colour);
        expect(measured.length, "no words found in the bar").toBeGreaterThan(4);
        expect(measured.filter((r) => r.line.startsWith("mark:"))).toHaveLength(2);
        const all = measured.map((r) => r.line).join(" · ");
        const below = measured.filter((r) => r.ratio < r.floor).map((r) => r.line);
        expect(below, `measured ${all}`).toEqual([]);
      });
    }
  }
});
