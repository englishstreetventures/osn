import { clearAccountSelection, signOut } from "@shared/rp-auth";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cardClass } from "../src/card";
import { signInCardClass } from "../src/sign-in-card-class";
import SignInPanel, { type SignInAuth } from "../src/sign-in-panel";
import { SIGN_IN_PENDING_RESET_MS } from "../src/sign-in-press";

const API = "https://api.cire.test";

let marker: string | null = null;
const auth = {
  startSignIn: vi.fn<SignInAuth["startSignIn"]>(),
  resumeSession: vi.fn<SignInAuth["resumeSession"]>(() => Promise.resolve(false)),
  readAuthError: () => marker,
  clearAuthError: vi.fn<SignInAuth["clearAuthError"]>(),
} satisfies SignInAuth;

function at(search: string) {
  window.history.replaceState(null, "", `/login${search}`);
}

function renderPanel() {
  render(() => <SignInPanel apiBase={API} auth={auth} />);
  return screen.getByRole("button", { name: /musubi/i });
}

function returnedTo(): string {
  const [config, returnTo] = auth.startSignIn.mock.calls.at(-1)!;
  expect(config).toEqual({ apiBase: API });
  const url = new URL(returnTo);
  expect(url.origin).toBe(window.location.origin);
  return url.pathname + url.search + url.hash;
}

function resumedTo(): string {
  const [, options] = auth.resumeSession.mock.calls.at(-1)!;
  const url = new URL(options.home);
  expect(url.origin).toBe(window.location.origin);
  return url.pathname + url.search + url.hash;
}

function pageshow(persisted: boolean) {
  const event = new Event("pageshow");
  Object.defineProperty(event, "persisted", { value: persisted });
  window.dispatchEvent(event);
  flush();
}

function advance(ms: number) {
  vi.advanceTimersByTime(ms);
  flush();
}

beforeEach(() => {
  sessionStorage.clear();
  clearAccountSelection();
  marker = null;
  at("");
  auth.startSignIn.mockClear();
  auth.resumeSession.mockClear();
  auth.clearAuthError.mockClear();
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  clearAccountSelection();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SignInPanel", () => {
  it("waits for a choice rather than leaving on mount", () => {
    renderPanel();
    expect(auth.startSignIn).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(auth.clearAuthError).not.toHaveBeenCalled();
  });

  it("asks whether this browser is signed in already, aiming at the dashboard", () => {
    const button = renderPanel();
    expect(auth.resumeSession).toHaveBeenCalledTimes(1);
    expect(resumedTo()).toBe("/");
    expect(button.textContent).toBe("Continue with musubi");
  });

  it("still checks for a session when arriving from a failed sign-in", () => {
    marker = "sign_in_failed";
    renderPanel();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(auth.resumeSession).toHaveBeenCalledTimes(1);
  });

  it("signs in, returning to the dashboard, with no prompt", () => {
    fireEvent.click(renderPanel());
    expect(auth.startSignIn).toHaveBeenCalledTimes(1);
    expect(returnedTo()).toBe("/");
    expect(auth.startSignIn.mock.calls[0]).toHaveLength(2);
  });

  it("passes prompt=select_account after explicit sign-out so the user can switch accounts", () => {
    render(() => (
      <SignInPanel apiBase={API} auth={{ ...auth, wantsAccountSelection: () => true }} />
    ));
    fireEvent.click(screen.getByRole("button", { name: /musubi/i }));
    expect(auth.startSignIn).toHaveBeenCalledTimes(1);
    expect(auth.startSignIn.mock.calls[0]?.[2]).toEqual({ prompt: "select_account" });
  });

  it("asks which account to use after a sign-out from this browser, and not before one", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({ signedIn: false }))),
    );
    const leave = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    const promptSent = () => {
      render(() => <SignInPanel apiBase={API} />);
      fireEvent.click(screen.getByRole("button", { name: /musubi/i }));
      cleanup();
      const url = new URL(String(leave.mock.lastCall?.[0]));
      expect(url.origin + url.pathname).toBe(`${API}/api/auth/oidc/start`);
      return url.searchParams.get("prompt");
    };

    expect(promptSent()).toBeNull();
    await signOut({ apiBase: API });
    expect(promptSent()).toBe("select_account");
  });

  it("leaves account creation to the issuer instead of offering a second door", () => {
    renderPanel();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /create account/i })).toBeNull();
    expect(screen.getByText(/create one on the next screen/i)).toBeTruthy();
  });

  it("explains a cancelled sign-in and strips the marker", () => {
    marker = "sign_in_declined";
    renderPanel();
    expect(screen.getByRole("alert").textContent).toMatch(/cancelled/i);
    expect(auth.clearAuthError).toHaveBeenCalledTimes(1);
    expect(auth.startSignIn).not.toHaveBeenCalled();
  });

  it.each([
    ["sign_in_failed", /did not go through/i],
    ["sign_in_unavailable", /temporarily unavailable/i],
  ])("shows its own line for %s", (given, line) => {
    marker = given;
    renderPanel();
    expect(screen.getByRole("alert").textContent).toMatch(line);
  });

  it.each(["something_new", "toString", "__proto__"])(
    "falls back to the generic message for %s",
    (given) => {
      marker = given;
      renderPanel();
      expect(screen.getByRole("alert").textContent).toMatch(/did not go through/i);
    },
  );

  it("retries on demand after a failure", () => {
    marker = "sign_in_failed";
    fireEvent.click(renderPanel());
    expect(auth.startSignIn).toHaveBeenCalledTimes(1);
    expect(returnedTo()).toBe("/");
  });

  it("resumes on the page a 401 bounced someone off", () => {
    at(`?returnTo=${encodeURIComponent("/weddings/abc?tab=guests#row-4")}`);
    fireEvent.click(renderPanel());
    expect(resumedTo()).toBe("/weddings/abc?tab=guests#row-4");
    expect(returnedTo()).toBe("/weddings/abc?tab=guests#row-4");
  });

  it("carries a ?name= target through sign-in only when it is a path on this origin", () => {
    at(`?returnTo=${encodeURIComponent("/?name=Amara%20%26%20Sam")}`);
    fireEvent.click(renderPanel());
    const kept = new URL(returnedTo(), window.location.origin);
    expect(kept.pathname).toBe("/");
    expect(kept.searchParams.get("name")).toBe("Amara & Sam");

    for (const crafted of [
      "https://evil.example/?name=Amara",
      "//evil.example/?name=Amara",
      "/\\evil.example/?name=Amara",
    ]) {
      cleanup();
      at(`?returnTo=${encodeURIComponent(crafted)}`);
      fireEvent.click(renderPanel());
      expect(returnedTo()).toBe("/");
    }
  });

  it("drops a sign-in marker carried inside the page it resumes on", () => {
    at(`?returnTo=${encodeURIComponent("/?auth_error=sign_in_failed&tab=x#/w/1")}`);
    fireEvent.click(renderPanel());
    expect(resumedTo()).toBe("/?tab=x#/w/1");
    expect(returnedTo()).toBe("/?tab=x#/w/1");
  });

  it.each([
    "https://evil.example/",
    "//evil.example/",
    "/\\evil.example",
    "/login",
    "/login/",
    "/login//",
    "/login?returnTo=/x",
    "javascript:alert(1)",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "evil",
  ])("refuses %s as a place to resume, and goes to the dashboard", (raw) => {
    at(`?returnTo=${encodeURIComponent(raw)}`);
    fireEvent.click(renderPanel());
    expect(resumedTo()).toBe("/");
    expect(returnedTo()).toBe("/");
  });

  it.each(["/loginx", "/x/login"])(
    "resumes on %s, which only looks like the sign-in page",
    (raw) => {
      at(`?returnTo=${encodeURIComponent(raw)}`);
      fireEvent.click(renderPanel());
      expect(resumedTo()).toBe(raw);
      expect(returnedTo()).toBe(raw);
    },
  );

  it("reads a long run of slashes in returnTo at once", () => {
    const raw = `/x${"/".repeat(30_000)}y`;
    at(`?returnTo=${encodeURIComponent(raw)}`);
    const button = renderPanel();
    const started = performance.now();
    fireEvent.click(button);
    expect(performance.now() - started).toBeLessThan(500);
    expect(resumedTo()).toBe(raw);
  });

  it("says it is connecting after a press, at full strength, and ignores a second", () => {
    vi.useFakeTimers();
    const button = renderPanel();
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(button);
    expect(button.textContent).toBe("Connecting to musubi…");
    expect(screen.getByRole("status").textContent).toBe("Connecting to musubi…");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    fireEvent.click(button);
    expect(auth.startSignIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toBe("");
    advance(100);
    expect(screen.getByRole("status").textContent).toBe("Still connecting to musubi…");
  });

  it("draws the connecting words before it leaves for the start leg", () => {
    const button = renderPanel();
    const drawn: string[] = [];
    auth.startSignIn.mockImplementationOnce(() => {
      drawn.push(button.textContent ?? "", screen.getByRole("status").textContent ?? "");
    });
    button.click();
    expect(drawn).toEqual(["Connecting to musubi…", "Connecting to musubi…"]);
  });

  it("comes back usable when the page is restored from the back-forward cache", () => {
    const button = renderPanel();
    fireEvent.click(button);
    pageshow(false);
    expect(button.textContent).toBe("Connecting to musubi…");
    pageshow(true);
    expect(button.textContent).toBe("Continue with musubi");
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(button);
    expect(auth.startSignIn).toHaveBeenCalledTimes(2);
  });

  it("gives a press after a restore its own ten seconds and its own words", () => {
    vi.useFakeTimers();
    const button = renderPanel();
    fireEvent.click(button);
    fireEvent.click(button);
    pageshow(true);
    advance(100);
    expect(screen.getByRole("status").textContent).toBe("");
    advance(4_900);
    fireEvent.click(button);
    advance(SIGN_IN_PENDING_RESET_MS - 5_000);
    expect(button.textContent).toBe("Connecting to musubi…");
    advance(5_000);
    expect(button.textContent).toBe("Continue with musubi");
  });
});

describe("signInCardClass", () => {
  it("is the opaque card at the largest padding, with the lit top edge", () => {
    expect(signInCardClass).toBe(
      `${cardClass({ padding: "xl", fill: "opaque" })} base:shadow-(--inner-lip)`,
    );
  });
});

describe("SignInPanel with the real sign-in calls", () => {
  it("reads and wipes the marker, asks for the session and leaves for the start leg", async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        fetched.push(String(input));
        return Promise.resolve(Response.json({ signedIn: false }));
      }),
    );
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    at(`?auth_error=sign_in_declined&returnTo=${encodeURIComponent("/w/1")}`);
    render(() => <SignInPanel apiBase={API} />);
    expect(screen.getByRole("alert").textContent).toMatch(/cancelled/i);
    expect(new URLSearchParams(window.location.search).has("auth_error")).toBe(false);
    await vi.waitFor(() => expect(fetched).toContain(`${API}/api/auth/session`));
    fireEvent.click(screen.getByRole("button"));
    const start = new URL(assign.mock.calls[0]![0] as string);
    expect(start.origin + start.pathname).toBe(`${API}/api/auth/oidc/start`);
    expect(start.searchParams.get("return_to")).toBe(`${window.location.origin}/w/1`);
  });
});
