import { AuthExpiredError } from "@shared/rp-auth";
import { afterEach, describe, expect, it } from "vitest";

import { keepAnswers, keepCode, keptAnswers, keptCode } from "../../src/lib/account-removal";
import {
  allAuthFirst,
  apiUrl,
  isAuthExpired,
  redirectToLogin,
  signOutToLogin,
  weddingPath,
} from "../../src/lib/api";

describe("isAuthExpired", () => {
  it("accepts the real error", () => {
    expect(isAuthExpired(new AuthExpiredError())).toBe(true);
  });

  it("accepts a structurally-equal error from another copy of the package", () => {
    expect(isAuthExpired({ _tag: "AuthExpiredError" })).toBe(true);
  });

  it("accepts an Effect FiberFailure printout", () => {
    const wrapped = {
      toString: () => "(FiberFailure) AuthExpiredError: Your session has expired.",
    };
    expect(isAuthExpired(wrapped)).toBe(true);
  });

  it("rejects an error that merely quotes the tag in its message", () => {
    const echoed = new Error("EnquiryApiError: AuthExpiredError");
    expect(isAuthExpired(echoed)).toBe(false);
  });

  it("rejects an unrelated failure", () => {
    expect(isAuthExpired(new Error("Network request failed"))).toBe(false);
    expect(isAuthExpired({ _tag: "ValidationError" })).toBe(false);
  });

  it("rejects a 403 shape — permission denied must not sign the user out", () => {
    expect(isAuthExpired({ status: 403, error: "read_only_role" })).toBe(false);
  });

  it("survives values that have no useful string form", () => {
    expect(isAuthExpired(null)).toBe(false);
    expect(isAuthExpired(undefined)).toBe(false);
    expect(isAuthExpired(Object.create(null))).toBe(false);
  });
});

describe("redirectToLogin", () => {
  const ORIGIN = "http://localhost:4322";
  const original = window.location.href;
  afterEach(() => {
    window.location.href = original;
  });

  it("remembers where the organiser was", () => {
    window.location.href = `${ORIGIN}/weddings/w1/guests?tab=rsvp#top`;
    redirectToLogin();
    expect(window.location.href).toBe(
      `${ORIGIN}/login/?returnTo=` + encodeURIComponent("/weddings/w1/guests?tab=rsvp#top"),
    );
  });

  it.each(["/login", "/login/", "/login//"])("does not remember %s itself", (path) => {
    window.location.href = `${ORIGIN}${path}?returnTo=%2Fwhatever`;
    redirectToLogin();
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
  });

  it.each(["/loginx", "/x/login"])("remembers %s, which only looks like the login page", (path) => {
    window.location.href = `${ORIGIN}${path}`;
    redirectToLogin();
    expect(window.location.href).toBe(`${ORIGIN}/login/?returnTo=` + encodeURIComponent(path));
  });

  it("reads a long run of slashes at once", () => {
    const path = `/${"/".repeat(30_000)}x`;
    window.location.href = `${ORIGIN}${path}`;
    const started = performance.now();
    redirectToLogin();
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("carries only a same-origin path, never an absolute URL", () => {
    window.location.href = `${ORIGIN}/weddings`;
    redirectToLogin();
    const returnTo = new URL(window.location.href).searchParams.get("returnTo");
    expect(returnTo).toBe("/weddings");
    expect(returnTo).not.toMatch(/^https?:/);
  });
});

describe("apiUrl", () => {
  it("prefixes the configured cire API origin", () => {
    expect(apiUrl("/api/organiser/weddings")).toMatch(/\/api\/organiser\/weddings$/);
  });
});

describe("weddingPath", () => {
  it("builds the wedding's path and appends the rest as written", () => {
    expect(weddingPath("wed_1")).toBe("/api/organiser/weddings/wed_1");
    expect(weddingPath("wed_1", "/tasks/reorder")).toBe(
      "/api/organiser/weddings/wed_1/tasks/reorder",
    );
  });

  it("keeps a slash, query or fragment in the id inside its segment", () => {
    expect(weddingPath("wed_1/../../admin?x=1#y", "/tasks")).toBe(
      "/api/organiser/weddings/wed_1%2F..%2F..%2Fadmin%3Fx%3D1%23y/tasks",
    );
    const url = new URL(weddingPath("wed_1/../../admin", "/tasks"), "https://api.example");
    expect(url.pathname).toBe("/api/organiser/weddings/wed_1%2F..%2F..%2Fadmin/tasks");
  });
});

describe("allAuthFirst", () => {
  it("resolves the values in order, like Promise.all", async () => {
    const [a, b, c] = await allAuthFirst([
      Promise.resolve(1),
      Promise.resolve("two"),
      Promise.resolve([3]),
    ]);
    expect(a).toBe(1);
    expect(b).toBe("two");
    expect(c).toEqual([3]);
  });

  it("prefers an expired session over a rejection that settled earlier", async () => {
    const slice = new Error("guest slice unavailable");
    const expired = new AuthExpiredError();
    await expect(
      allAuthFirst([
        Promise.reject(slice),
        new Promise((_, reject) => setTimeout(() => reject(expired), 5)),
      ]),
    ).rejects.toBe(expired);
  });

  it("throws the first rejection when none of them is an expired session", async () => {
    const first = new Error("first");
    await expect(
      allAuthFirst([Promise.reject(first), Promise.reject(new Error("second"))]),
    ).rejects.toBe(first);
  });

  it("waits for every promise before choosing, so a later auth failure still wins", async () => {
    const expired = new AuthExpiredError();
    let settled = false;
    const slow = new Promise((_, reject) =>
      setTimeout(() => {
        settled = true;
        reject(expired);
      }, 10),
    );
    await expect(allAuthFirst([Promise.reject(new Error("fast")), slow])).rejects.toBe(expired);
    expect(settled).toBe(true);
  });
});

describe("signOutToLogin", () => {
  const ORIGIN = "http://localhost:4322";
  const original = window.location.href;
  afterEach(() => {
    window.location.href = original;
  });

  it("goes to the login page with nothing to resume and forgets any kept removal confirmation", async () => {
    window.location.href = `${ORIGIN}/#/w/w1/guests`;
    keepCode("code_secret");
    keepAnswers({ answered: ["a1"], deleteEverything: false });
    await signOutToLogin(() => Promise.resolve());
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
    expect(keptCode()).toBeNull();
    expect(keptAnswers()).toBeNull();
  });

  it("keeps the expired-session redirect the sign-out sets off from carrying the page", async () => {
    window.location.href = `${ORIGIN}/#/w/w1/guests`;
    await signOutToLogin(async () => {
      redirectToLogin();
      expect(window.location.href).toBe(`${ORIGIN}/login/`);
      window.location.href = `${ORIGIN}/#/w/w1/guests`;
    });
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
  });

  it("still leaves for the login page when the sign-out request fails", async () => {
    window.location.href = `${ORIGIN}/#/w/w1/guests`;
    await expect(signOutToLogin(() => Promise.reject(new Error("offline")))).rejects.toThrow(
      "offline",
    );
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
  });
});
