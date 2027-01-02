import { describe, it, expect } from "vitest";

import {
  createTurnstileVerifier,
  siteverify,
  SITEVERIFY_URL,
  TESTING_SECRET,
  type FetchLike,
} from "../src/index";

function stubFetch(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
): { fetch: FetchLike; calls: Array<{ url: string; init?: RequestInit }> } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: FetchLike = async (url, reqInit) => {
    calls.push({ url: String(url), init: reqInit });
    return {
      ok: init.ok ?? true,
      status: init.status ?? 200,
      json: async () => body,
    } as Response;
  };
  return { fetch: fetchImpl, calls };
}

describe("createTurnstileVerifier — key-optional branch", () => {
  it("returns null when the secret is undefined (unconfigured → skip)", () => {
    expect(createTurnstileVerifier(undefined)).toBeNull();
  });

  it("returns null when the secret is empty or whitespace", () => {
    expect(createTurnstileVerifier("")).toBeNull();
    expect(createTurnstileVerifier("   ")).toBeNull();
  });
});

describe("verifier.verify — fail-closed semantics (configured)", () => {
  it("passes on a Cloudflare success:true response", async () => {
    const { fetch, calls } = stubFetch({ success: true });
    const verifier = createTurnstileVerifier("0xSECRET", fetch)!;
    const result = await verifier.verify("good-token", "203.0.113.7");
    expect(result.ok).toBe(true);
    expect(result.errorCodes).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(SITEVERIFY_URL);
  });

  it("rejects on success:false (invalid token)", async () => {
    const { fetch } = stubFetch({ success: false, "error-codes": ["invalid-input-response"] });
    const verifier = createTurnstileVerifier("0xSECRET", fetch)!;
    const result = await verifier.verify("bad-token");
    expect(result.ok).toBe(false);
    expect(result.errorCodes).toEqual(["invalid-input-response"]);
  });

  it("rejects a duplicate (already-redeemed, single-use) token", async () => {
    const { fetch } = stubFetch({ success: false, "error-codes": ["timeout-or-duplicate"] });
    const verifier = createTurnstileVerifier("0xSECRET", fetch)!;
    const result = await verifier.verify("reused-token");
    expect(result.ok).toBe(false);
    expect(result.errorCodes).toContain("timeout-or-duplicate");
  });

  it("rejects a missing/blank token WITHOUT a network call", async () => {
    const { fetch, calls } = stubFetch({ success: true });
    const verifier = createTurnstileVerifier("0xSECRET", fetch)!;
    expect((await verifier.verify(undefined)).ok).toBe(false);
    expect((await verifier.verify("")).ok).toBe(false);
    expect((await verifier.verify("   ")).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("fails closed when siteverify returns a non-2xx", async () => {
    const { fetch } = stubFetch({}, { ok: false, status: 502 });
    const verifier = createTurnstileVerifier("0xSECRET", fetch)!;
    const result = await verifier.verify("token");
    expect(result.ok).toBe(false);
    expect(result.errorCodes).toEqual(["http-502"]);
  });

  it("keeps Cloudflare's own codes from a non-2xx, as it answers a secret it does not know", async () => {
    const codes = { success: false, "error-codes": ["invalid-input-secret"] };
    const { fetch } = stubFetch(codes, { ok: false, status: 400 });
    expect(await createTurnstileVerifier("0xSECRET", fetch)!.verify("token")).toEqual({
      ok: false,
      errorCodes: ["http-400", "invalid-input-secret"],
    });
  });

  it("rejects a non-2xx that says success, or whose body is not JSON", async () => {
    const { fetch } = stubFetch({ success: true }, { ok: false, status: 500 });
    expect((await createTurnstileVerifier("0xSECRET", fetch)!.verify("token")).ok).toBe(false);
    const page: FetchLike = async () => new Response("<html>", { status: 503 });
    expect(await createTurnstileVerifier("0xSECRET", page)!.verify("token")).toEqual({
      ok: false,
      errorCodes: ["http-503"],
    });
  });

  it.each([
    [200, []],
    [400, ["http-400"]],
  ])(
    "refuses a %d whose codes are not a list of words, and keeps none of them",
    async (status, kept) => {
      for (const codes of ["invalid-input-secret", { 0: "invalid-input-secret" }, [7, null]]) {
        const { fetch } = stubFetch(
          { success: false, "error-codes": codes },
          { ok: status < 300, status },
        );
        expect(await createTurnstileVerifier("0xSECRET", fetch)!.verify("token")).toEqual({
          ok: false,
          errorCodes: kept,
        });
      }
    },
  );

  it("fails closed (never throws) when fetch rejects", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("network down");
    };
    const verifier = createTurnstileVerifier("0xSECRET", fetchImpl)!;
    const result = await verifier.verify("token");
    expect(result.ok).toBe(false);
    expect(result.errorCodes).toEqual(["siteverify-unreachable"]);
  });
});

describe("an answer to one of Cloudflare's test secrets", () => {
  const TESTING = { success: true, metadata: { result_with_testing_key: true } };
  const REFUSING = { refuseTestingSecret: true };
  const answerTo = (body: unknown, options?: typeof REFUSING) =>
    createTurnstileVerifier("0xSECRET", stubFetch(body).fetch, options)!.verify("token");

  it("is refused under a code of its own, beside Cloudflare's, where the verifier is told to", async () => {
    expect(await answerTo(TESTING, REFUSING)).toEqual({ ok: false, errorCodes: [TESTING_SECRET] });
    const failing = { ...TESTING, success: false, "error-codes": ["invalid-input-response"] };
    expect(await answerTo(failing, REFUSING)).toEqual({
      ok: false,
      errorCodes: ["invalid-input-response", TESTING_SECRET],
    });
  });

  it("passes where the verifier is not told to refuse it", async () => {
    expect(await answerTo(TESTING)).toEqual({ ok: true, errorCodes: [] });
    expect(await siteverify("0xSECRET", "token", null, stubFetch(TESTING).fetch)).toEqual({
      ok: true,
      errorCodes: [],
    });
  });

  it.each([
    [undefined],
    [null],
    [{}],
    [{ result_with_testing_key: false }],
    [{ result_with_testing_key: "true" }],
  ])("is not what a real secret's answer is taken for: metadata %j", async (metadata) => {
    expect(await answerTo({ success: true, metadata }, REFUSING)).toEqual({
      ok: true,
      errorCodes: [],
    });
  });
});

describe("siteverify — wire format", () => {
  it("POSTs secret + response + remoteip as urlencoded form", async () => {
    const { fetch, calls } = stubFetch({ success: true });
    await siteverify("0xSECRET", "the-token", "203.0.113.7", fetch);
    const body = String(calls[0]!.init!.body);
    const params = new URLSearchParams(body);
    expect(params.get("secret")).toBe("0xSECRET");
    expect(params.get("response")).toBe("the-token");
    expect(params.get("remoteip")).toBe("203.0.113.7");
    expect(calls[0]!.init!.method).toBe("POST");
  });

  it("omits remoteip when not provided", async () => {
    const { fetch, calls } = stubFetch({ success: true });
    await siteverify("0xSECRET", "the-token", null, fetch);
    const params = new URLSearchParams(String(calls[0]!.init!.body));
    expect(params.has("remoteip")).toBe(false);
  });

  it("never embeds the secret in the URL (only the POST body)", async () => {
    const { fetch, calls } = stubFetch({ success: true });
    await siteverify("0xSECRET", "tok", "1.2.3.4", fetch);
    expect(calls[0]!.url).not.toContain("0xSECRET");
  });
});
