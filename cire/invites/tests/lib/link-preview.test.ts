import { describe, expect, it } from "vitest";

import { LINK_PREVIEW_IMAGE_PATH, linkPreviewTags } from "../../src/lib/link-preview";

const HERO_PATH = "/api/invite/anita-ben/image/hero?v=abc123";

function imageOf(visible: boolean): string | undefined {
  const tags = linkPreviewTags({
    invite: {
      hero: { title: "Anita & Ben", subtitle: null, imageUrl: HERO_PATH },
      visibility: { hero: visible },
    },
    title: "Anita & Ben · You're Invited",
    path: "/cire/invite?slug=anita-ben",
    siteOrigin: "https://cire.example",
    apiUrl: "https://api.cire.example",
  });
  return tags.find((tag) => tag.key === "og:image")?.content;
}

describe("linkPreviewTags", () => {
  it("never puts a switched-off hero photo on the card", () => {
    expect(imageOf(false)).toBe(`https://cire.example${LINK_PREVIEW_IMAGE_PATH}`);
  });
});
