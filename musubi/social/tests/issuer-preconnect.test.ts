import { describe, expect, it } from "vitest";

import { issuerPreconnect } from "../vite.config";

type Descriptor = { tag: string; attrs?: Record<string, string>; injectTo?: string };

function emit(issuerUrl: string | undefined): Descriptor[] {
  const plugin = issuerPreconnect();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- only `env` is read
  (plugin.configResolved as any)({ env: { VITE_OSN_ISSUER_URL: issuerUrl } });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- no-arg call
  return (plugin.transformIndexHtml as any)() as Descriptor[];
}

describe("issuerPreconnect", () => {
  it("emits one preconnect for the issuer origin", () => {
    const tags = emit("https://id.musubi.social");
    expect(tags).toHaveLength(1);
    expect(tags[0]!.tag).toBe("link");
    expect(tags[0]!.attrs?.rel).toBe("preconnect");
    expect(tags[0]!.attrs?.href).toBe("https://id.musubi.social");
  });

  it("opens the connection in credentialed CORS mode", () => {
    expect(emit("https://id.musubi.social")[0]!.attrs?.crossorigin).toBe("use-credentials");
  });

  it("preconnects to the origin only, never a path", () => {
    const tags = emit("https://id.musubi.social/authorize?x=1#f");
    expect(tags[0]!.attrs?.href).toBe("https://id.musubi.social");
  });

  it("goes in the head before anything that could start a request", () => {
    expect(emit("https://id.musubi.social")[0]!.injectTo).toBe("head-prepend");
  });

  it("emits nothing rather than a dead tag when the issuer is unset or malformed", () => {
    expect(emit(undefined)).toEqual([]);
    expect(emit("")).toEqual([]);
    expect(emit("not a url")).toEqual([]);
  });

  it("normalises a non-default port into the origin", () => {
    expect(emit("http://localhost:4000")[0]!.attrs?.href).toBe("http://localhost:4000");
  });
});
