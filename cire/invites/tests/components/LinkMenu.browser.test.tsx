import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";
import { LinkMenu, type LinkMenuItem } from "../../src/components/LinkMenu";

const ITEMS: LinkMenuItem[] = [
  { label: "Google Calendar", href: "https://calendar.example/google" },
  { label: "Outlook.com", href: "https://calendar.example/outlook" },
];

afterEach(async () => {
  cleanup();
  await page.viewport(390, 844);
});

const frame = () => new Promise(requestAnimationFrame);

async function openAt(top: number, left: number) {
  await page.viewport(390, 844);
  render(() => (
    <div style={{ "padding-top": `${top}px`, "padding-left": `${left}px` }}>
      <LinkMenu label="Add to calendar" menuLabel="Add to calendar options" items={ITEMS} />
    </div>
  ));
  const trigger = screen.getByRole("button", { name: "Add to calendar" });
  fireEvent.click(trigger, { detail: 1 });
  await Promise.resolve();
  await frame();
  const menu = screen.getByRole("menu");
  return { trigger, menu };
}

function durBase(): number {
  const probe = document.createElement("div");
  probe.style.transitionDuration = "var(--dur-base)";
  document.body.append(probe);
  const ms = parseFloat(getComputedStyle(probe).transitionDuration) * 1000;
  probe.remove();
  return ms;
}

function firstFrame(menu: HTMLElement) {
  const running = menu.getAnimations();
  expect(running).toHaveLength(1);
  const pop = running[0] as CSSAnimation;
  pop.pause();
  pop.currentTime = 0;
  const style = getComputedStyle(menu);
  const sample = {
    name: pop.animationName,
    duration: Number(pop.effect?.getTiming().duration),
    opacity: Number(style.opacity),
    transform: style.transform,
    origin: style.transformOrigin.split(" ").map(parseFloat),
  };
  pop.finish();
  return sample;
}

describe("LinkMenu's pop", () => {
  it("grows from its trigger's top corner as it opens under it", async () => {
    const { trigger, menu } = await openAt(120, 24);
    const sample = firstFrame(menu);
    const t = trigger.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    expect(m.top).toBeGreaterThan(t.bottom);

    expect(sample.name).toBe("ui-enter");
    expect(sample.duration).toBe(durBase());
    expect(sample.opacity).toBe(0);
    expect(sample.transform).toBe(`matrix(0.96, 0, 0, 0.96, 0, 0)`);
    expect(sample.origin[0]).toBeCloseTo(t.left - m.left, 0);
    expect(sample.origin[1]).toBe(0);
  });

  it("grows from its trigger's bottom corner as it opens over it, near the right edge", async () => {
    const { trigger, menu } = await openAt(760, 300);
    const sample = firstFrame(menu);
    const t = trigger.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    expect(m.bottom).toBeLessThan(t.top);
    expect(t.left - m.left).toBeGreaterThan(100);

    expect(sample.origin[0]).toBeCloseTo(t.left - m.left, 0);
    expect(sample.origin[1]).toBeCloseTo(m.height, 0);
  });

  it("has no exit: a close takes it out of the document at once", async () => {
    const { trigger } = await openAt(120, 24);
    fireEvent.click(trigger, { detail: 1 });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
