import { expect, it } from "vitest";

import { createFirstScroll } from "../../src/components/first-scroll";
import { renderIsland } from "../test-support/astro-island";

function Probe() {
  const scrolled = createFirstScroll();
  return <i data-scrolled={String(scrolled())} />;
}

it("reads as unscrolled on the server, and touches no window to render or dispose", async () => {
  expect(typeof window).toBe("undefined");
  const html = await renderIsland(Probe, {});
  expect(html).toContain('data-scrolled="false"');
}, 1000);
