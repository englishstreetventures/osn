import type { APIContext } from "astro";
import { describe, expect, it } from "vitest";

import { POST, prerender } from "../../../src/pages/cire/visits-off";

async function post(url: string, cookie = ""): Promise<Response> {
  const request = new Request(url, { method: "POST", headers: { cookie } });
  return POST({ request, url: new URL(url) } as APIContext);
}

const MARKER = "Path=/; Max-Age=34560000; SameSite=Lax";

describe("POST /cire/visits-off", () => {
  it("sets the __Host- marker for 400 days, readable by the page, and nothing else on https", async () => {
    const response = await post("https://invite.example.test/cire/visits-off");
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toEqual([
      `__Host-cire_visits_off=1; ${MARKER}; Secure`,
    ]);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("adds the bare name over http, where a browser may refuse the other", async () => {
    const response = await post("http://localhost:4321/cire/visits-off");
    expect(response.headers.getSetCookie()).toEqual([
      `__Host-cire_visits_off=1; ${MARKER}; Secure`,
      `cire_visits_off=1; ${MARKER}`,
    ]);
  });

  it("answers the same whatever cookies the request carries", async () => {
    const url = "https://invite.example.test/cire/visits-off?x=1";
    const plain = await post(url);
    const loaded = await post(url, "__Host-cire_consent=%7B%22visits%22%3Atrue%7D; a=b");
    expect(loaded.headers.getSetCookie()).toEqual(plain.headers.getSetCookie());
  });

  it("runs per request", () => {
    expect(prerender).toBe(false);
  });
});
