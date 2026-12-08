import { render, cleanup } from "@solidjs/testing-library";
import { describe, it, expect, afterEach } from "vitest";

import { Icon } from "../../src/components/Icon";

describe("Icon", () => {
  afterEach(cleanup);

  it("renders nothing for an unknown icon name", () => {
    const { container } = render(() => <Icon name="nonexistent" />);
    expect(container.innerHTML).toBe("");
  });
});
