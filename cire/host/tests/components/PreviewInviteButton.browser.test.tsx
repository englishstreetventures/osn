import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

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

import PreviewInviteButton from "../../src/components/PreviewInviteButton";

function mountAt(width: number) {
  const result = render(() => (
    <div class="@container/frame" style={{ width: `${width}px` }}>
      <PreviewInviteButton weddingId="wed_bootstrap" />
    </div>
  ));
  const button = result.container.querySelector("button") as HTMLButtonElement;
  return {
    button,
    glyph: button.querySelector("span[aria-hidden='true']") as HTMLElement,
    label: button.querySelector("span:not([aria-hidden])") as HTMLElement,
  };
}

describe("PreviewInviteButton — painted", () => {
  afterEach(() => cleanup());

  it("paints the glyph and clips the label on a phone-width bar", () => {
    const { button, glyph, label } = mountAt(400);

    const box = button.getBoundingClientRect();
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
    expect(getComputedStyle(button).display).not.toBe("none");

    expect(getComputedStyle(glyph).display).not.toBe("none");
    expect(glyph.getBoundingClientRect().width).toBeGreaterThan(0);

    const labelStyle = getComputedStyle(label);
    expect(labelStyle.display).not.toBe("none");
    expect(labelStyle.position).toBe("absolute");
    expect(label.getBoundingClientRect().width).toBeLessThanOrEqual(1);
  });

  it("swaps to the written label once the bar is wide enough", () => {
    const { button, glyph, label } = mountAt(900);

    const labelStyle = getComputedStyle(label);
    expect(labelStyle.position).toBe("static");
    expect(label.getBoundingClientRect().width).toBeGreaterThan(1);
    expect(label.textContent).toContain("Preview invite");

    expect(getComputedStyle(glyph).display).toBe("none");

    expect(button.getBoundingClientRect().width).toBeGreaterThan(60);
  });
});
