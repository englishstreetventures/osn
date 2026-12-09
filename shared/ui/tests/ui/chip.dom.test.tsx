import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import { Chip } from "../../src/ui/chip";

afterEach(cleanup);

const TODAY =
  "base:font-ui-body base:inline-flex base:shrink-0 base:items-center base:rounded-ui-pill " +
  "base:px-2.5 base:py-0.5 base:text-ui-xs base:tracking-ui-wider base:whitespace-nowrap base:uppercase " +
  "base:bg-ui-surface/60 base:text-ui-ink-secondary";

describe("Chip's default", () => {
  it("renders the neutral classes it rendered before", () => {
    const { container } = render(() => <Chip>draft</Chip>);
    expect(container.firstElementChild?.getAttribute("class")).toBe(TODAY);
  });

  it("appends a caller's class last", () => {
    const { container } = render(() => <Chip class="mt-1">draft</Chip>);
    expect(container.firstElementChild?.getAttribute("class")).toBe(`${TODAY} mt-1`);
  });
});
