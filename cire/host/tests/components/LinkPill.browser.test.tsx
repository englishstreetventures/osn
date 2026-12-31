import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cardClass } from "@cire/ui/card";
import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { TipLayer } from "../../src/components/ActionTip";

import "../../src/styles/global.css";
import { Globe } from "../../src/components/icons";
import { InstagramMark, LINK_PILL_ROW, LinkPill } from "../../src/components/LinkPill";

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

function Row(props: { width: string; children: JSX.Element }) {
  return (
    <div style={{ width: props.width }} class={LINK_PILL_ROW}>
      {props.children}
    </div>
  );
}

function pills() {
  return (
    <>
      <LinkPill href="https://bloom.example" mark={Globe} label="Website" />
      <LinkPill href="https://instagram.com/bloom" mark={InstagramMark} label="Instagram" />
      <LinkPill
        href="https://shop.example/napkins"
        hint="to the shop page for Napkins"
        label="Link"
      />
    </>
  );
}

const box = (el: Element) => el.getBoundingClientRect();
const word = (link: HTMLElement) => box(link.querySelector("span")!);

describe("LinkPill", () => {
  it("is the portal's 28px pill, word and mark side by side, in a row with room", () => {
    render(() => <Row width="40rem">{pills()}</Row>);
    for (const name of [/^Website/, /^Instagram/, /^Link/]) {
      const link = screen.getByRole("link", { name });
      expect(box(link).height).toBe(28);
      expect(box(link).width).toBeGreaterThan(40);
      expect(word(link).width).toBeGreaterThan(10);
      const radius = Number.parseFloat(getComputedStyle(link).borderTopLeftRadius);
      expect(radius).toBeGreaterThanOrEqual(14);
      const probe = document.createElement("div");
      probe.style.fontSize = "var(--ui-text-xs)";
      document.body.append(probe);
      expect(getComputedStyle(link).fontSize).toBe(getComputedStyle(probe).fontSize);
      probe.remove();
      expect(getComputedStyle(link).fontWeight).toBe("500");
      const ink = document.createElement("div");
      ink.style.color = "var(--ui-accent-ink)";
      document.body.append(ink);
      expect(getComputedStyle(link).color).toBe(getComputedStyle(ink).color);
      ink.remove();
    }
  });

  it("drops a marked pill's word to a 28px circle in a narrow row, keeping its name", () => {
    render(() => <Row width="12rem">{pills()}</Row>);
    for (const name of ["Website (opens in a new tab)", "Instagram (opens in a new tab)"]) {
      const link = screen.getByRole("link", { name });
      expect(box(link).width).toBe(28);
      expect(box(link).height).toBe(28);
      expect(word(link).width).toBeLessThanOrEqual(1);
    }
    const plain = screen.getByRole("link", {
      name: "Link to the shop page for Napkins (opens in a new tab)",
    });
    expect(word(plain).width).toBeGreaterThan(10);
  });

  it("shows a circle's word on hover and on keyboard focus, and no tip while the word is on the pill", async () => {
    const [width, setWidth] = createSignal("12rem");
    render(() => (
      <div style={{ padding: "80px" }}>
        <Row width={width()}>{pills()}</Row>
        <TipLayer />
      </div>
    ));
    const tip = () => document.querySelector("[data-tip-panel]")?.textContent ?? null;
    const website = screen.getByRole("link", { name: /^Website/ });
    await vi.waitFor(() => expect(website.dataset.tip).toBe("Website"));
    await userEvent.hover(website);
    await vi.waitFor(() => expect(tip()).toBe("Website"));
    await userEvent.unhover(website);
    await vi.waitFor(() => expect(tip()).toBeNull());
    await userEvent.tab();
    expect(document.activeElement).toBe(website);
    await vi.waitFor(() => expect(tip()).toBe("Website"));
    expect(screen.getByRole("link", { name: /^Link/ }).dataset.tip).toBeUndefined();

    website.blur();
    setWidth("40rem");
    await vi.waitFor(() => expect(website.dataset.tip).toBeUndefined());
    expect(word(website).width).toBeGreaterThan(10);
  });

  it("closes a circle's tip when the pointer leaves a pill whose word has come back", async () => {
    const [width, setWidth] = createSignal("12rem");
    render(() => (
      <div style={{ padding: "80px" }}>
        <Row width={width()}>{pills()}</Row>
        <p>Elsewhere</p>
        <TipLayer />
      </div>
    ));
    const tip = () => document.querySelector("[data-tip-panel]")?.textContent ?? null;
    const website = screen.getByRole("link", { name: /^Website/ });
    await vi.waitFor(() => expect(website.dataset.tip).toBe("Website"));
    await userEvent.hover(website);
    await vi.waitFor(() => expect(tip()).toBe("Website"));

    setWidth("40rem");
    await vi.waitFor(() => expect(website.dataset.tip).toBeUndefined());
    await userEvent.hover(screen.getByText("Elsewhere"));
    await vi.waitFor(() => expect(tip()).toBeNull());
  });

  it("opens no tip for a pill whose word comes back while the pointer rests on it", async () => {
    const [width, setWidth] = createSignal("12rem");
    render(() => (
      <div style={{ padding: "80px" }}>
        <Row width={width()}>{pills()}</Row>
        <TipLayer />
      </div>
    ));
    const website = screen.getByRole("link", { name: /^Website/ });
    await vi.waitFor(() => expect(website.dataset.tip).toBe("Website"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    website.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(vi.getTimerCount()).toBe(1);
    const unfolded = new Promise<void>((resolve) => {
      new MutationObserver(() => resolve()).observe(website, { attributeFilter: ["data-tip"] });
    });
    setWidth("40rem");
    await unfolded;
    expect(website.dataset.tip).toBeUndefined();
    vi.runAllTimers();
    flush();
    expect(document.querySelector("[data-tip-panel]")).toBeNull();
  });

  for (const theme of ["light", "dark"] as const) {
    for (const [ground, wrap] of [
      ["page", (pill: JSX.Element) => <div>{pill}</div>],
      ["card", (pill: JSX.Element) => <div class={cardClass()}>{pill}</div>],
    ] as const) {
      it(`holds its word at ${WCAG_TEXT_MIN}:1 under the pointer on the ${ground}, ${theme}`, async () => {
        document.documentElement.dataset.theme = theme;
        render(() => wrap(<LinkPill href="https://bloom.example" mark={Globe} label="Website" />));
        const link = screen.getByRole("link");
        await userEvent.hover(link);
        await Promise.all(link.getAnimations().map((a) => a.finished));
        const under = backdropOf(link);
        const ink = composite([under, getComputedStyle(link).color]);
        expect(contrastRatio(ink, under)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      });
    }
  }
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
