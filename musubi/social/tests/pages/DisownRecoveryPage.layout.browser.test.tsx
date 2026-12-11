import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/App.css";

const mocks = vi.hoisted(() => ({
  disown: vi.fn<(token: string) => Promise<void>>(),
}));

vi.mock("../../src/lib/disown-client", () => ({
  disownRecovery: (token: string) => mocks.disown(token),
}));

import { captureDisownToken } from "../../src/lib/disown";
import { DisownRecoveryPage } from "../../src/pages/DisownRecoveryPage";

const PHONE = { width: 320, height: 640 };
const DESKTOP = { width: 1280, height: 800 };

async function atViewport({ width, height }: { width: number; height: number }) {
  const resized =
    innerWidth === width && innerHeight === height
      ? Promise.resolve()
      : new Promise<void>((resolve) =>
          window.addEventListener("resize", () => resolve(), { once: true }),
        );
  await page.viewport(width, height);
  await resized;
}

function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function painted() {
  await nextFrame();
  await nextFrame();
  await document.fonts.ready;
}

describe("DisownRecoveryPage layout", () => {
  beforeEach(() => {
    mocks.disown.mockReset();
    window.history.replaceState(null, "", "/");
    captureDisownToken();
  });

  afterEach(() => {
    cleanup();
  });

  it("fits confirm and done cards in a 320px phone column with 44px CTA targets and 13px body copy", async () => {
    mocks.disown.mockResolvedValue(undefined);
    await atViewport(PHONE);
    const fixture = `rdt_test.${"c".repeat(16)}`;
    window.history.replaceState(null, "", `/recovery/disown#token=${fixture}`);
    captureDisownToken();

    render(() => <DisownRecoveryPage />);
    await painted();

    const heading = screen.getByRole("heading", { level: 1, name: "Undo this account recovery?" });
    const card = heading.closest("main > *") as HTMLElement;
    expect(card.getBoundingClientRect().width).toBe(272);
    expect(card.scrollWidth).toBe(card.clientWidth);
    expect(document.documentElement.scrollWidth).toBe(PHONE.width);

    const body = card.querySelector("p") as HTMLElement;
    expect(getComputedStyle(body).fontSize).toBe("13px");
    expect(getComputedStyle(body).lineHeight).toBe("18px");

    const confirmButton = screen.getByRole("button", { name: "Undo this recovery" });
    expect(confirmButton.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

    fireEvent.click(confirmButton);
    await screen.findByRole("heading", { level: 1, name: "Recovery undone" });
    await painted();

    const doneLink = screen.getByRole("link", { name: /Go to Musubi/ });
    expect(doneLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(document.documentElement.scrollWidth).toBe(PHONE.width);
  });

  it("renders the invalid-link card at desktop width with no horizontal overflow", async () => {
    await atViewport(DESKTOP);
    window.history.replaceState(null, "", "/recovery/disown");
    captureDisownToken();

    render(() => <DisownRecoveryPage />);
    await painted();

    expect(
      screen.getByRole("heading", { level: 1, name: "This link is no longer valid" }),
    ).toBeTruthy();
    expect(document.documentElement.scrollWidth).toBe(DESKTOP.width);
  });
});
