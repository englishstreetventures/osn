import { describe, expect, it } from "bun:test";

import { DEFAULT_ORGANISER_ORIGIN, organiserOriginFrom } from "../../src/lib/organiser-origin";

describe("organiserOriginFrom", () => {
  it("takes the second entry, trimmed", () => {
    expect(organiserOriginFrom("https://invite.test,https://host.test")).toBe("https://host.test");
    expect(organiserOriginFrom("https://invite.test, https://host.test ,https://vendor.test")).toBe(
      "https://host.test",
    );
  });

  it("falls back to the production portal when the list names no organiser origin", () => {
    expect(organiserOriginFrom("https://invite.test")).toBe(DEFAULT_ORGANISER_ORIGIN);
    expect(organiserOriginFrom("https://invite.test,")).toBe(DEFAULT_ORGANISER_ORIGIN);
    expect(organiserOriginFrom("")).toBe(DEFAULT_ORGANISER_ORIGIN);
  });
});
