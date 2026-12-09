import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/App.css";

import { MobileNav } from "../../src/components/MobileNav";

afterEach(() => {
  cleanup();
});

function renderNav() {
  return render(() => (
    <MemoryRouter root={(props) => <>{props.children}</>}>
      <Route path="*" component={MobileNav} />
    </MemoryRouter>
  ));
}

const labels = () =>
  [...document.querySelectorAll<HTMLElement>('nav[aria-label="Primary"] a span')].filter(
    (span) => span.textContent !== "",
  );

describe("the bottom bar's labels", () => {
  it.each([320, 360, 390, 767])("stay clear of each other and on screen at %ipx", async (width) => {
    await page.viewport(width, 640);
    renderNav();
    const boxes = labels().map((span) => span.getBoundingClientRect());
    expect(boxes).toHaveLength(5);
    for (const [i, box] of boxes.entries()) {
      expect(box.left, `label ${i} starts on screen`).toBeGreaterThanOrEqual(0);
      expect(box.right, `label ${i} ends on screen`).toBeLessThanOrEqual(width);
    }
    for (const [i, box] of boxes.slice(0, -1).entries()) {
      expect(box.right, `label ${i} ends before label ${i + 1}`).toBeLessThan(boxes[i + 1]!.left);
    }
  });

  it("says Orgs on a phone, and names the tab Organisations", async () => {
    await page.viewport(320, 640);
    renderNav();
    expect(labels().map((span) => span.textContent)).toEqual([
      "Connections",
      "Search",
      "Discover",
      "Orgs",
      "Settings",
    ]);
    const tab = screen.getByRole("link", { name: "Organisations" });
    expect(tab.getAttribute("href")).toBe("/organisations");
  });
});
