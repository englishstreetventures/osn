import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ShareEventButton } from "../../src/components/ShareEventButton";

import "../../src/app.css";

afterEach(() => cleanup());

const shot = (name: string) => `__screenshots__/share-sheet-edge.browser.test.tsx/${name}.png`;

const frames = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

function resolved(colour: string): string {
  const probe = document.createElement("div");
  probe.style.backgroundColor = colour;
  document.body.append(probe);
  const value = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return value;
}

async function open(width: number, height: number) {
  await page.viewport(width, height);
  render(() => <ShareEventButton eventId="evt_1" eventTitle="Picnic" />);
  await userEvent.click(screen.getByRole("button", { name: "Share event" }));
  const sheet = await vi.waitFor(() => screen.getByRole("dialog", { name: "Share event" }));
  const timed = document.getAnimations().filter((a) => a.timeline instanceof DocumentTimeline);
  await Promise.all(timed.map((a) => a.finished.catch(() => undefined)));
  await frames();
  const header = screen.getByRole("heading", { name: "Share event" }).parentElement!;
  return { sheet, header, band: () => getComputedStyle(header, "::after") };
}

it("draws no line and no fade under the title row when the sheet fits", async () => {
  const { sheet, header, band } = await open(390, 844);
  expect(sheet.scrollHeight).toBeLessThanOrEqual(sheet.clientHeight);
  expect(getComputedStyle(header).position).toBe("sticky");
  expect(getComputedStyle(header).borderBottomColor).toBe("rgba(0, 0, 0, 0)");
  expect(Number(band().opacity)).toBe(0);
  await page.screenshot({ path: shot("390x844") });
});

it("keeps the title row and its × in place on a short phone, the fade in pulse's sheet colour", async () => {
  const { sheet, header, band } = await open(390, 844);
  await page.viewport(390, Math.floor((sheet.getBoundingClientRect().height - 48) / 0.85));
  await frames();
  expect(sheet.scrollHeight - sheet.clientHeight).toBeGreaterThan(16);
  expect(Number(band().opacity)).toBe(0);

  sheet.scrollTop = sheet.scrollHeight;
  await frames();
  const top = sheet.getBoundingClientRect().top + sheet.clientTop;
  expect(Math.abs(header.getBoundingClientRect().top - top)).toBeLessThanOrEqual(0.5);
  const close = screen.getByRole("button", { name: "Close" }).getBoundingClientRect();
  expect(close.top).toBeGreaterThanOrEqual(top);
  expect(close.bottom).toBeLessThanOrEqual(header.getBoundingClientRect().bottom);
  expect(Number(band().opacity)).toBe(1);
  const card = resolved("oklch(1 0 0)");
  expect(getComputedStyle(sheet).backgroundColor).toBe(card);
  expect(band().backgroundColor).toBe(card);
  expect(band().maskImage).toBe("linear-gradient(rgb(0, 0, 0), rgba(0, 0, 0, 0))");
  await page.screenshot({ path: shot("390-short-end") });
});
