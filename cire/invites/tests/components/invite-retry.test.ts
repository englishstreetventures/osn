import { createEffect, createRoot, createSignal, flush, type Accessor } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createInviteRetry,
  type InviteCustomisationResponse,
} from "../../src/components/invite-retry";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Painted {
  theme: string | null;
}

const FALLBACK: Painted = { theme: "painted" };

function mount(options: {
  slug?: () => string | undefined;
  fallback?: () => Painted;
  select?: (body: InviteCustomisationResponse) => Painted;
}) {
  let data!: Accessor<Painted>;
  let dispose!: () => void;
  createRoot((d) => {
    dispose = d;
    data = createInviteRetry<InviteCustomisationResponse, Painted>({
      apiUrl: () => "https://api.test",
      slug: options.slug ?? (() => "my-slug"),
      fallback: options.fallback ?? (() => FALLBACK),
      select: options.select ?? ((body) => ({ theme: body.theme?.headingFont ?? null })),
    });
  });
  flush();
  return { data, dispose };
}

const okResponse = (body: unknown) =>
  ({ ok: true, status: 200, json: () => Promise.resolve(body) }) as unknown as Response;
const statusResponse = (status: number, json = vi.fn(() => Promise.resolve({}))) =>
  ({ ok: false, status, json }) as unknown as Response;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createInviteRetry", () => {
  it("fetches the invite endpoint once, no-store and credentialed", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(okResponse({})));
    vi.stubGlobal("fetch", fetchMock);

    const { dispose } = mount({});
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.test/api/invite/my-slug",
      expect.objectContaining({ cache: "no-store", credentials: "include" }),
    );
    dispose();
  });

  it("encodes the slug into a single path segment", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(okResponse({})));
    vi.stubGlobal("fetch", fetchMock);

    const { dispose } = mount({ slug: () => "a b/../c?x" });
    await settle();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.test/api/invite/a%20b%2F..%2Fc%3Fx",
      expect.objectContaining({ cache: "no-store" }),
    );
    dispose();
  });

  it("replaces the fallback with the response, mapped through `select`", async () => {
    const body: InviteCustomisationResponse = {
      theme: { headingFont: "Lato", bodyFont: null, palette: null, tones: null },
      details: { eyebrow: "Join us", heading: null },
      welcome: { message: "Hello" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(okResponse(body))),
    );
    const select = vi.fn((b: InviteCustomisationResponse) => ({
      theme: b.welcome?.message ?? null,
    }));

    const { data, dispose } = mount({ select });
    await settle();

    expect(select).toHaveBeenCalledTimes(1);
    expect(select.mock.calls[0]![0]).toEqual(body);
    expect(data()).toEqual({ theme: "Hello" });
    dispose();
  });

  it("leaves the painted value alone on a non-OK response, without reading or mapping it", async () => {
    const json = vi.fn(() => Promise.resolve({ theme: null }));
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(statusResponse(500, json))),
    );
    const select = vi.fn(() => ({ theme: "live" }));

    const { data, dispose } = mount({ select });
    await settle();

    expect(data()).toBe(FALLBACK);
    expect(json).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    dispose();
  });

  it("leaves the painted value alone when an OK response has an unparseable body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.reject(new SyntaxError("Unexpected token <")),
        } as unknown as Response),
      ),
    );
    const select = vi.fn(() => ({ theme: "live" }));

    const { data, dispose } = mount({ select });
    await settle();

    expect(data()).toBe(FALLBACK);
    expect(select).not.toHaveBeenCalled();
    dispose();
  });

  it("keeps the value's identity through a failed retry, so nothing downstream re-runs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(statusResponse(503))),
    );
    const seen: Painted[] = [];
    let dispose!: () => void;
    createRoot((d) => {
      dispose = d;
      const data = createInviteRetry<InviteCustomisationResponse, Painted>({
        apiUrl: () => "https://api.test",
        slug: () => "my-slug",
        fallback: () => ({ theme: "painted" }),
        select: () => ({ theme: "live" }),
      });
      createEffect(data, (value) => {
        seen.push(value);
      });
    });
    await settle();

    expect(seen).toHaveLength(1);
    dispose();
  });

  it("follows the fallback's inputs until a response lands", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(statusResponse(500))),
    );
    const [theme, setTheme] = createSignal<string | null>("before");
    const { data, dispose } = mount({ fallback: () => ({ theme: theme() }) });
    await settle();

    expect(data()).toEqual({ theme: "before" });
    setTheme("after");
    flush();
    expect(data()).toEqual({ theme: "after" });
    dispose();
  });

  it("never fetches when there is no slug", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(okResponse({})));
    vi.stubGlobal("fetch", fetchMock);

    const { data, dispose } = mount({ slug: () => undefined });
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(data()).toBe(FALLBACK);
    dispose();
  });

  it("aborts the request when the island is disposed", () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }),
    );

    const { dispose } = mount({});
    expect(signal?.aborted).toBe(false);
    dispose();
    expect(signal?.aborted).toBe(true);
  });
});
