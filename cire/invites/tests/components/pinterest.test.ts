import { describe, it, expect } from "vitest";

import {
  isEmbeddablePinterestBoardUrl,
  isSafePinterestLinkUrl,
} from "../../src/components/pinterest";

describe("isSafePinterestLinkUrl", () => {
  it.each([
    "https://pinterest.com/user/board",
    "https://www.pinterest.com/user/board/",
    "https://www.pinterest.com.au/example/catholic-wedding-guest-moodboard/",
    "https://pinterest.co.uk/user/wedding-inspo",
    "https://pinterest.ca/user/board",
    "https://www.pinterest.de/user/board",
    "https://pin.it/abc123",
    "https://pin.it/3xKp9Qd/",
    "https://pinterest.com/user",
    "https://pinterest.com/pin/123456789",
    "https://pinterest.com/user/board/section",
    "https://pinterest.com/user/board?utm=share",
    "https://www.pinterest.com/user/board#notes",
  ])("accepts %s", (url) => {
    expect(isSafePinterestLinkUrl(url)).toBe(true);
  });

  it.each([
    "http://pinterest.com/user/board",
    "http://pin.it/abc123",
    "https://evil.com/user/board",
    "https://pinterest.com.evil.com/user/board",
    "https://notpinterest.com/user/board",
    "https://pin.it.evil.com/abc",
    "javascript:alert(1)",
    "data:text/html,<script>",
    "",
    "not a url",
  ])("rejects %s", (url) => {
    expect(isSafePinterestLinkUrl(url)).toBe(false);
  });
});

describe("isEmbeddablePinterestBoardUrl", () => {
  it.each([
    "https://pinterest.com/user/board",
    "https://www.pinterest.com/user/board",
    "https://pinterest.com/user/board/",
    "https://www.pinterest.com.au/user/board",
    "https://pinterest.co.uk/user/board",
    "https://www.pinterest.co.uk/user/wedding-inspo/",
    "https://www.pinterest.com.au/example/catholic-wedding-guest-moodboard/",
    "https://pinterest.com/user/board/section",
    "https://pinterest.com/user/board/section/",
  ])("accepts %s", (url) => {
    expect(isEmbeddablePinterestBoardUrl(url)).toBe(true);
  });

  it.each([
    "http://pinterest.com/user/board",
    "https://pinterest.xyz/user/board",
    "https://pinterest.com/user",
    "https://pinterest.com/",
    "https://pin.it/abc123",
    "https://evil.com/user/board",
    "https://pinterest.com.evil.com/user/board",
    "javascript:alert(1)",
    "https://pinterest.com/user/board/section/extra",
    "https://pinterest.com/user with spaces/board",
    "https://pinterest.com/user/board?utm=evil",
    "https://pinterest.com/user/board#frag",
    "",
  ])("rejects %s", (url) => {
    expect(isEmbeddablePinterestBoardUrl(url)).toBe(false);
  });
});
