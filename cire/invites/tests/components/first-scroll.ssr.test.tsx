import { renderToStringAsync } from "@solidjs/web";
import { Loading } from "solid-js";
import { expect, it } from "vitest";

import { createFirstScroll } from "../../src/components/first-scroll";

function Probe() {
  const scrolled = createFirstScroll();
  return <i data-scrolled={String(scrolled())} />;
}

it("reads as unscrolled on the server, and touches no window to render or dispose", async () => {
  expect(typeof window).toBe("undefined");
  const html = await renderToStringAsync(() => (
    <Loading>
      <Probe />
    </Loading>
  ));
  expect(html).toContain('data-scrolled="false"');
}, 1000);
