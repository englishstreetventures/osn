import { afterEach, describe, expect, it, vi } from "vitest";

import { navigateTo } from "../../src/lib/api";

const assigned: string[] = [];
const originalHref = "https://host.test/dashboard";

function stubLocation() {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      get href() {
        return originalHref;
      },
      set href(value: string) {
        assigned.push(value);
      },
    },
  });
}

afterEach(() => {
  assigned.length = 0;
  vi.restoreAllMocks();
});

describe("navigateTo", () => {
  it("navigates to an https URL", () => {
    stubLocation();
    navigateTo("https://pay.test/cs_1");
    expect(assigned).toEqual(["https://pay.test/cs_1"]);
  });

  it("navigates to an http URL, which local dev needs", () => {
    stubLocation();
    navigateTo("http://localhost:4322/x");
    expect(assigned).toEqual(["http://localhost:4322/x"]);
  });

  it("refuses a javascript: URL rather than executing it", () => {
    stubLocation();
    navigateTo("javascript:alert(document.cookie)");
    expect(assigned).toEqual([]);
  });

  it("refuses data: and other schemes", () => {
    stubLocation();
    navigateTo("data:text/html,<script>1</script>");
    navigateTo("vbscript:msgbox");
    navigateTo("file:///etc/passwd");
    expect(assigned).toEqual([]);
  });

  it("refuses a string that is not a URL at all", () => {
    stubLocation();
    navigateTo("");
    navigateTo("://////");
    expect(assigned).toEqual([]);
  });
});
