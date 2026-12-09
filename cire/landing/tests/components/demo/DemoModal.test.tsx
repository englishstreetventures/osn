import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import { DemoModal } from "../../../src/components/demo/DemoModal";

afterEach(cleanup);

function mount() {
  return render(() => (
    <DemoModal open={true} onClose={() => {}}>
      <p>body</p>
    </DemoModal>
  ));
}

describe("DemoModal", () => {
  it("ranks the close chip above the panel's contents", () => {
    const { getByLabelText } = mount();
    const close = getByLabelText("Close");
    const classes = close.className.split(/\s+/);
    expect(classes).toContain("absolute");
    expect(classes).toContain("z-10");
  });
});
