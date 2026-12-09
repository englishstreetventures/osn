import { createRoot, createSignal, flush } from "solid-js";
import { describe, expect, it } from "vitest";

import { createSelected } from "../../src/lib/selected";

describe("createSelected", () => {
  it("chooses no key while nothing is chosen, one spelled 'null' or 'undefined' included", () => {
    const [chosen, setChosen] = createSignal<string | null | undefined>(null);
    const { isSelected, dispose } = createRoot((disposeRoot) => ({
      isSelected: createSelected(chosen),
      dispose: disposeRoot,
    }));
    expect(isSelected("null")).toBe(false);

    setChosen("a");
    flush();
    expect(isSelected("a")).toBe(true);

    setChosen(undefined);
    flush();
    expect(isSelected("a")).toBe(false);
    expect(isSelected("undefined")).toBe(false);
    dispose();
  });
});
