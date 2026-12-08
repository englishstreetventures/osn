// @vitest-environment node
import { renderToString } from "@solidjs/web";
import { describe, expect, it } from "vitest";

import DietaryPresetsPopover from "../src/dietary-presets-popover";

/**
 * In Node there is no `window`, so `@solidjs/vite-plugin` compiles this file
 * for the server, as a server render of the picker would run.
 */
describe("DietaryPresetsPopover, rendered on a server", () => {
  it("renders the fields inline rather than throwing where there is no window", () => {
    let html = "";
    expect(() => {
      html = renderToString(() => <DietaryPresetsPopover value={[]} onChange={() => {}} />);
    }).not.toThrow();
    expect(html).toContain('type="checkbox"');
  });
});
