import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import Card from "../src/card";

import "./test-support/tailwind.css";

const REM = 16;

afterEach(async () => {
  cleanup();
  await page.viewport(414, 896);
});

const room = () => {
  const { paddingTop, paddingLeft, rowGap } = getComputedStyle(screen.getByText("Words"));
  return `${paddingTop} ${paddingLeft}, gap ${rowGap}`;
};

const inPanel = (px: number) =>
  render(() => (
    <div class="@container/panel" style={{ width: `${px}px` }}>
      <Card padding="snug">Words</Card>
    </div>
  ));

describe("the snug step", () => {
  it.each([
    [56 * REM, "20px 20px, gap 12px"],
    [56 * REM - 1, "10px 14px, gap 6px"],
    [20 * REM, "10px 14px, gap 6px"],
  ])("in a panel %ipx wide is %s", async (width, expected) => {
    await page.viewport(1100, 800);
    inPanel(width);
    expect(room()).toBe(expected);
  });

  it("is the ordinary card on a page that names no panel", async () => {
    await page.viewport(700, 800);
    render(() => <Card padding="snug">Words</Card>);
    expect(room()).toBe("20px 20px, gap 12px");
  });

  it("keeps its small panel's room in a window under 20rem", async () => {
    await page.viewport(319, 640);
    inPanel(300);
    expect(room()).toBe("10px 14px, gap 6px");
  });
});
