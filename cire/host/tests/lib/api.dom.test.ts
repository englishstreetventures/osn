import { AuthExpiredError } from "@shared/rp-auth";
import { resetToasts, toast, toasts } from "@shared/toast";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  allAuthFirst,
  apiUrl,
  isAuthExpired,
  redirectToLogin,
  signOutToLogin,
  weddingPath,
} from "../../src/lib/api";
import { holdReturn } from "../../src/lib/entry-state";
import { keepAnswers, keepCode, keptAnswers, keptCode } from "../../src/lib/removal-storage";
import { __resetUndoDelete, deleteWithUndo } from "../../src/lib/undo-delete";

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

  it("keeps the request a support email links to", () => {
    window.location.href = `${ORIGIN}/#/help/sup_1`;
    redirectToLogin();
    expect(window.location.href).toBe(
      `${ORIGIN}/login/?returnTo=${encodeURIComponent("/#/help/sup_1")}`,
    );
  });

  it.each([
    [
      { weddingId: "wed_a", module: "setup", purchaseId: "upg_1" },
      "?w=wed_a&m=setup&upgrade=upg_1",
    ],
    [{ weddingId: "wed_a", module: "setup", purchaseId: null }, "?w=wed_a&m=setup"],
  ] as const)("remembers a return from Stripe still to be said, %j", (found, search) => {
    window.location.href = `${ORIGIN}/${search}#/w/wed_a/setup/plan`;
    holdReturn(found);
    expect(window.location.search).toBe("");
    redirectToLogin();
    const returnTo = new URL(window.location.href).searchParams.get("returnTo");
    expect(returnTo).toBe(`/${search}#/w/wed_a/setup/plan`);
    history.replaceState(null, "");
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
    expect(weddingPath("wed_1", "/tasks/t1")).toBe("/api/organiser/weddings/wed_1/tasks/t1");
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
    vi.useRealTimers();
    resetToasts();
    __resetUndoDelete();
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

  const deleteRow = (commit: () => Promise<void>, key = "row:1") =>
    deleteWithUndo({
      key,
      message: "Deleted “Bower”",
      undoName: "Undo deleting “Bower”",
      restored: "Restored “Bower”",
      hide: () => {},
      restore: () => {},
      commit,
    });

  it("ends the session once a delete still waiting on its undo toast has an answer", async () => {
    const order: string[] = [];
    deleteRow(async () => {
      order.push("delete sent");
      await new Promise((done) => setTimeout(done, 10));
      order.push("delete answered");
    });
    await signOutToLogin(async () => {
      order.push("signed out");
    });
    expect(order).toEqual(["delete sent", "delete answered", "signed out"]);
  });

  it("waits for a delete whose toast has just gone", async () => {
    const order: string[] = [];
    let answer = () => {};
    deleteRow(async () => {
      order.push("delete sent");
      await new Promise<void>((done) => (answer = done));
      order.push("delete answered");
    });
    toast.remove(toasts()[0]!.id);
    await vi.waitFor(() => expect(order).toEqual(["delete sent"]));
    const left = signOutToLogin(async () => {
      order.push("signed out");
    });
    setTimeout(answer, 10);
    await left;
    expect(order).toEqual(["delete sent", "delete answered", "signed out"]);
  });

  it("sends a delete pressed while it waits at once, and waits for that one too", async () => {
    const order: string[] = [];
    const answers: (() => void)[] = [];
    const slow = (name: string) => async () => {
      order.push(`${name} sent`);
      await new Promise<void>((done) => answers.push(done));
      order.push(`${name} answered`);
    };
    deleteRow(slow("first"));
    const left = signOutToLogin(async () => {
      order.push("signed out");
    });
    deleteRow(slow("second"), "row:2");
    expect(order).toEqual(["first sent", "second sent"]);
    answers[0]!();
    await new Promise((done) => setTimeout(done, 10));
    answers[1]!();
    await left;
    expect(order).toEqual([
      "first sent",
      "second sent",
      "first answered",
      "second answered",
      "signed out",
    ]);
  });

  it("signs out as the page closes, once, when it closes during the wait", async () => {
    let answer = () => {};
    deleteRow(() => new Promise<void>((done) => (answer = done)));
    const logout = vi.fn(() => Promise.resolve());
    const left = signOutToLogin(logout);
    expect(logout).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pagehide"));
    expect(logout).toHaveBeenCalledTimes(1);
    answer();
    await left;
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["is refused", () => Promise.reject(new Error("delete 500"))],
    ["never gets an answer", () => new Promise<void>(() => {})],
  ])("still signs out when a pending delete %s", async (_, commit) => {
    vi.useFakeTimers();
    window.location.href = `${ORIGIN}/#/w/w1/vendors`;
    deleteRow(commit);
    const logout = vi.fn(() => Promise.resolve());
    const left = signOutToLogin(logout);
    await vi.advanceTimersByTimeAsync(3000);
    await left;
    expect(logout).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(`${ORIGIN}/login/`);
  });
});
