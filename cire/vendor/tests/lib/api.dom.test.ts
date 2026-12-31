import { afterEach, describe, expect, it, vi } from "vitest";

import { redirectToLogin, signOutToLogin } from "../../src/lib/api";

const ORIGIN = "http://localhost:4323";
const original = window.location.href;

afterEach(() => {
  window.location.href = original;
});

describe("redirectToLogin", () => {
  it("remembers the thread the vendor was reading", () => {
    window.location.href = `${ORIGIN}/#/orgs/org_1/threads/th_2`;
    redirectToLogin();
    expect(window.location.href).toBe(
      `${ORIGIN}/login/?returnTo=` + encodeURIComponent("/#/orgs/org_1/threads/th_2"),
    );
  });

  it("keeps the request a support email links to", () => {
    window.location.href = `${ORIGIN}/#/help/sup_1`;
    redirectToLogin();
    expect(window.location.href).toBe(
      `${ORIGIN}/login/?returnTo=${encodeURIComponent("/#/help/sup_1")}`,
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
    const path = `/login${"/".repeat(60_000)}x`;
    window.location.href = `${ORIGIN}${path}`;
    const started = performance.now();
    redirectToLogin();
    expect(performance.now() - started).toBeLessThan(500);
    expect(window.location.href).toBe(`${ORIGIN}/login/?returnTo=` + encodeURIComponent(path));
  });

  it("carries only a same-origin path, never an absolute URL", () => {
    window.location.href = `${ORIGIN}/claim?code=abc`;
    redirectToLogin();
    const returnTo = new URL(window.location.href).searchParams.get("returnTo");
    expect(returnTo).toBe("/claim?code=abc");
  });
});

describe("signOutToLogin", () => {
  it("goes to the login page with nothing to resume, after the sign-out", async () => {
    window.location.href = `${ORIGIN}/#/orgs/org_1/threads/th_2`;
    await signOutToLogin(() => Promise.resolve());
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
  });

  it("keeps the expired-session redirect the sign-out sets off from carrying the page", async () => {
    window.location.href = `${ORIGIN}/#/orgs/org_1/threads/th_2`;
    await signOutToLogin(async () => {
      redirectToLogin();
      expect(window.location.href).toBe(`${ORIGIN}/login/`);
      window.location.href = `${ORIGIN}/#/orgs/org_1/threads/th_2`;
    });
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
  });

  it("forgets the invite the tab was holding before it signs out, and when that fails too", async () => {
    sessionStorage.setItem("cire.vendor.claim-token", "tok");
    let heldAtSignOut: string | null = "unread";
    await signOutToLogin(async () => {
      heldAtSignOut = sessionStorage.getItem("cire.vendor.claim-token");
    });
    expect(heldAtSignOut).toBeNull();

    sessionStorage.setItem("cire.vendor.claim-token", "tok");
    const offline = signOutToLogin(vi.fn().mockRejectedValue(new Error("offline")));
    await expect(offline).rejects.toThrow("offline");
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBeNull();
  });

  it("signs out where the browser refuses the page its storage", async () => {
    const refused = vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    const logout = vi.fn(async () => {});
    window.location.href = `${ORIGIN}/#/orgs/org_1`;
    await signOutToLogin(logout);
    expect(logout).toHaveBeenCalledOnce();
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
    refused.mockRestore();
  });

  it("still leaves for the login page when the sign-out request fails", async () => {
    window.location.href = `${ORIGIN}/#/orgs/org_1/threads/th_2`;
    await expect(signOutToLogin(() => Promise.reject(new Error("offline")))).rejects.toThrow(
      "offline",
    );
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
  });
});
