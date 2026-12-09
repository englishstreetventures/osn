import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/api", () => ({ apiUrl: (path: string) => `https://api.test${path}` }));

import { inviteImageSrc } from "../../src/lib/invite-image";

describe("inviteImageSrc", () => {
  it("starts the query when the path has none", () => {
    expect(inviteImageSrc("/api/invite/anita-ben/image/hero")).toBe(
      "https://api.test/api/invite/anita-ben/image/hero?variant=card",
    );
  });
});
