import { render, cleanup } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createSessionRestore,
  hasClaimedHint,
  hasPlusOneHint,
  noteClaimed,
} from "../../src/components/claim-session";
import type { ClaimResult } from "../../src/components/types";

function claimResult(publicId = "OKAFOR-LILY-AB12CD"): ClaimResult {
  return {
    publicId,
    familyName: "Okafor",
    members: [
      { guestId: "g-chidi", firstName: "Chidi", lastName: "Okafor", nickname: null, eventIds: [] },
    ],
    events: [],
    rsvps: [],
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mount(options?: {
  initial?: ClaimResult | null;
  slug?: string;
  onRestored?: (r: ClaimResult) => void;
}) {
  const [result, setResult] = createSignal<ClaimResult | null>(options?.initial ?? null);
  const onRestored = vi.fn((r: ClaimResult) => {
    setResult(r);
    options?.onRestored?.(r);
  });
  render(() => {
    createSessionRestore({
      apiUrl: "https://api.test",
      slug: options?.slug ?? "anita-and-ben",
      result,
      onRestored,
    });
    return null;
  });
  return { onRestored, result, setResult };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  noteClaimed();
});

afterEach(() => {
  cleanup();
  document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("createSessionRestore", () => {
  it("restores the invite when the session resolves", async () => {
    const payload = claimResult();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(payload)));

    const { onRestored } = mount();
    await settle();

    expect(onRestored).toHaveBeenCalledOnce();
    expect(onRestored.mock.calls[0]![0].publicId).toBe("OKAFOR-LILY-AB12CD");
  });

  it("requests the restore endpoint with the household cookie, uncached", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(claimResult()));
    vi.stubGlobal("fetch", fetchMock);

    mount();
    await settle();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.test/api/claim/session?slug=anita-and-ben",
      expect.objectContaining({ credentials: "include", cache: "no-store" }),
    );
  });

  it("does not fetch at all when the invite is already open", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(claimResult()));
    vi.stubGlobal("fetch", fetchMock);

    mount({ initial: claimResult() });
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not restore over a ?code= deep-link — the explicit code wins", async () => {
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");
    const fetchMock = vi.fn().mockResolvedValue(json(claimResult()));
    vi.stubGlobal("fetch", fetchMock);

    const { onRestored } = mount();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it("never clobbers a claim that landed while the restore was in flight", async () => {
    let release!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
    );

    const { onRestored, setResult } = mount();
    setResult(claimResult("TYPED-BY-GUEST-0001"));
    release(json(claimResult("STALE-FROM-SESSION")));
    await settle();

    expect(onRestored).not.toHaveBeenCalled();
  });

  it("ignores a 200 whose body is not a claim payload", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ familyName: "Okafor" })));

    const { onRestored } = mount();
    await settle();

    expect(onRestored).not.toHaveBeenCalled();
  });

  it.each([429, 500, 503])(
    "degrades to the code form on a %i, not a broken page",
    async (status) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: "nope" }, status)));

      const { onRestored } = mount();
      await settle();

      expect(onRestored).not.toHaveBeenCalled();
    },
  );

  it("survives a rejected fetch (offline / DNS failure)", async () => {
    const onUnhandled = vi.fn();
    process.on("unhandledRejection", onUnhandled);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const { onRestored } = mount();
    await settle();

    process.off("unhandledRejection", onUnhandled);
    expect(onRestored).not.toHaveBeenCalled();
    expect(onUnhandled).not.toHaveBeenCalled();
  });

  it("never calls the API for a browser that has not claimed here", async () => {
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    const fetchMock = vi.fn().mockResolvedValue(json(claimResult()));
    vi.stubGlobal("fetch", fetchMock);

    const { onRestored } = mount();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it("does not restore without a slug — an unscoped restore has no correct answer", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(claimResult()));
    vi.stubGlobal("fetch", fetchMock);

    const { onRestored } = mount({ slug: "" });
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it("keeps the hint on a 401 — a wrong-wedding 401 must not disable a good session", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: "Invalid credentials" }, 401)));
    mount();
    await settle();

    expect(document.cookie).toContain("cire_claimed=");
  });
});

describe("noteClaimed", () => {
  it("records whether the claim showed the plus-one prompt", () => {
    noteClaimed(true);
    expect(hasClaimedHint()).toBe(true);
    expect(hasPlusOneHint()).toBe(true);

    noteClaimed(false);
    expect(hasClaimedHint()).toBe(true);
    expect(hasPlusOneHint()).toBe(false);
  });

  it("reports no plus-one prompt when there is no hint at all", () => {
    document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    expect(hasClaimedHint()).toBe(false);
    expect(hasPlusOneHint()).toBe(false);
  });
});
