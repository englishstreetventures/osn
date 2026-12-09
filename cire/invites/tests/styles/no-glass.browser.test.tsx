import { GLASS_FILL } from "@cire/ui/lib/glass";
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import "../../src/styles/global.css";

afterEach(cleanup);

describe("the guest site's stylesheet", () => {
  it("carries none of the portals' glass", () => {
    const { container } = render(() => <span class={GLASS_FILL}>Glass</span>);
    const style = getComputedStyle(container.firstElementChild!);
    expect(style.backdropFilter).toBe("none");
    expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(style.boxShadow).toBe("none");
  });
});
