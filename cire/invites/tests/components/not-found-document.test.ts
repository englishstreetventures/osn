import { describe, expect, it } from "vitest";

import source from "../../src/components/NotFoundDocument.astro?raw";

describe("the not-found page", () => {
  it("counts no visit: its address is whatever was typed, a code included", () => {
    expect(source).toContain("<ConsentBanner client:idle countVisits={false} />");
  });

  it("tells the next page nothing of its address", () => {
    expect(source).toContain('<meta name="referrer" content="no-referrer" />');
  });
});
