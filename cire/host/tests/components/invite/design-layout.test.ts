import { DEFAULT_DESIGN_ID, DESIGNS } from "@cire/invite-designs";
import { describe, expect, it } from "vitest";

import { designLayout, LAYOUTS } from "../../../src/components/invite/design-layout";

describe("designLayout", () => {
  it("gives every catalog design an entry of its own", () => {
    expect(DESIGNS.map((d) => d.id).toSorted()).toEqual(Object.keys(LAYOUTS).toSorted());
  });

  it("falls back to the default pack for an unknown or absent id", () => {
    const fallback = designLayout(DEFAULT_DESIGN_ID);
    expect(designLayout("not-a-design")).toEqual(fallback);
    expect(designLayout(null)).toEqual(fallback);
    expect(designLayout(undefined)).toEqual(fallback);
  });

  it("falls back for PROTOTYPE keys too, which a bare lookup would resolve", () => {
    const fallback = designLayout(DEFAULT_DESIGN_ID);
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      expect(designLayout(key)).toEqual(fallback);
    }
  });
});
