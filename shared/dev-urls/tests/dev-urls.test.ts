import { describe, expect, it } from "vitest";

import { DEV_APPS, devPort, devRpId, devUrls } from "../src/index";

const portless = (url: string) => ({ PORTLESS_URL: url });

describe("devUrls", () => {
  it("falls back to fixed localhost ports with no PORTLESS_URL", () => {
    const urls = devUrls("@cire/host", {});
    expect(urls["@cire/api"]).toBe("http://localhost:8787");
    expect(urls["@osn/api"]).toBe("http://localhost:4000");
  });

  it("keeps a multi-label custom TLD", () => {
    const urls = devUrls("@osn/api", portless("https://id.musubi.local.test"));
    expect(urls["@musubi/social"]).toBe("https://musubi.local.test");
    expect(urls["@pulse/web"]).toBe("https://pulse.local.test");
  });

  it("keeps a non-default proxy port", () => {
    const urls = devUrls("@pulse/web", portless("http://pulse.localhost:1355"));
    expect(urls["@pulse/api"]).toBe("http://api.pulse.localhost:1355");
  });

  it("takes an app name that starts the host as having no prefix", () => {
    const urls = devUrls("@cire/landing", portless("https://cire.localhost"));
    expect(urls["@cire/api"]).toBe("https://api.cire.localhost");
  });

  it("does not match the app name inside a longer label", () => {
    const urls = devUrls("@cire/landing", portless("https://apicire.localhost"));
    expect(urls["@cire/api"]).toBe("http://localhost:8787");
  });

  it("takes the app name from the right when a worktree prefix repeats it", () => {
    const urls = devUrls("@cire/landing", portless("https://cire.cire.localhost"));
    expect(urls["@cire/api"]).toBe("https://cire.api.cire.localhost");
    expect(urls["@cire/landing"]).toBe("https://cire.cire.localhost");
  });

  it("falls back when the URL does not contain the caller's own name", () => {
    const urls = devUrls("@cire/host", portless("https://something-else.localhost"));
    expect(urls["@cire/api"]).toBe("http://localhost:8787");
  });

  it("falls back on an unparseable URL", () => {
    const urls = devUrls("@cire/host", portless("not a url"));
    expect(urls["@cire/api"]).toBe("http://localhost:8787");
  });

  it("covers every app in the map", () => {
    const urls = devUrls("@osn/api", portless("https://id.musubi.localhost"));
    expect(Object.keys(urls).toSorted()).toEqual(Object.keys(DEV_APPS).toSorted());
  });
});

describe("devRpId", () => {
  it("is plain localhost without portless", () => {
    expect(devRpId("@osn/api", {})).toBe("localhost");
  });

  it("drops the worktree prefix so one rpId covers every worktree", () => {
    expect(devRpId("@osn/api", portless("https://my-branch.id.musubi.localhost"))).toBe(
      "musubi.localhost",
    );
  });

  it("follows a custom TLD", () => {
    expect(devRpId("@osn/api", portless("https://id.musubi.local.test"))).toBe("musubi.local.test");
  });
});

describe("devPort", () => {
  it("uses the port portless assigned", () => {
    expect(devPort(4321, { PORT: "4567" })).toBe(4567);
  });

  it("falls back rather than binding somewhere nothing is proxied", () => {
    for (const port of ["", "0", "abc", "-1", "70000", "4321.5"]) {
      expect(devPort(4321, { PORT: port })).toBe(4321);
    }
  });
});
