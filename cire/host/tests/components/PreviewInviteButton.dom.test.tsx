import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

const toastErrorSpy = vi.fn();

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: (...args: unknown[]) => toastErrorSpy(...args) },
}));

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import PreviewInviteButton from "../../src/components/PreviewInviteButton";
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

type FakeWindow = ReturnType<typeof makeFakeWindow>;

function makeFakeWindow() {
  const win = {
    location: { href: "" },
    opener: {} as unknown,
    close: vi.fn(),
  };
  return win;
}

function makeOpenSpy(win: FakeWindow | null) {
  return vi.fn(
    (_url?: string | URL, _target?: string, _features?: string): FakeWindow | null => win,
  );
}

function clickPreview() {
  render(() => <PreviewInviteButton weddingId="wed_bootstrap" />);
  fireEvent.click(screen.getByRole("button", { name: /Preview invite/i }));
}

describe("PreviewInviteButton", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    toastErrorSpy.mockReset();
    vi.unstubAllGlobals();
  });

  it("collapses to its glyph on a narrow bar without dropping its accessible name", () => {
    render(() => <PreviewInviteButton weddingId="wed_bootstrap" />);
    const button = screen.getByRole("button", { name: "Preview invite" });

    const label = button.querySelector("span:not([aria-hidden])") as HTMLElement;
    expect(label.className).toContain("sr-only");
    expect(label.className).toContain("@2xl/frame:not-sr-only");
    expect(label.className).not.toContain("hidden");

    const glyph = button.querySelector("span[aria-hidden='true']") as HTMLElement;
    expect(glyph.textContent?.trim()).toBe("◎");
    expect(glyph.className).toContain("@2xl/frame:hidden");
  });

  it("opens the tab synchronously, before the auth fetch settles", async () => {
    let resolveFetch!: (res: Response) => void;
    authFetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );
    const win = makeFakeWindow();
    const openSpy = makeOpenSpy(win);
    vi.stubGlobal("open", openSpy);

    clickPreview();

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    const [openUrl, openTarget, openFeatures] = openSpy.mock.calls[0]!;
    expect(openUrl).toBe("");
    expect(openTarget).toBe("_blank");
    expect(String(openFeatures ?? "")).not.toContain("noopener");
    expect(win.opener).toBeNull();
    const button = screen.getByRole("button");
    await waitFor(() => expect(button.getAttribute("aria-busy")).toBe("true"));

    resolveFetch(
      new Response(
        JSON.stringify({
          publicId: "HOST-ABCDEF0123456789ABCDEF01",
          slug: "alexander-samantha-a1b2c3",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    await waitFor(() => expect(win.location.href).toContain("&code=HOST-ABCDEF0123456789ABCDEF01"));
    await waitFor(() => expect(button.getAttribute("aria-busy")).not.toBe("true"));
  });

  it("points the opened tab at the guest invite with the slug and code in the query on success", async () => {
    authFetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          publicId: "HOST-ABCDEF0123456789ABCDEF01",
          slug: "alexander-samantha-a1b2c3",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    const win = makeFakeWindow();
    const openSpy = makeOpenSpy(win);
    vi.stubGlobal("open", openSpy);

    clickPreview();

    await waitFor(() => expect(win.location.href).not.toBe(""));
    const [url, init] = authFetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/api/organiser/weddings/wed_bootstrap/preview-code");
    expect((init as RequestInit).method).toBe("POST");

    expect(win.location.href).toBe(
      "http://localhost:4321/cire/invite?slug=alexander-samantha-a1b2c3&code=HOST-ABCDEF0123456789ABCDEF01&envelope=1",
    );
    expect(win.opener).toBeNull();
    expect(win.close).not.toHaveBeenCalled();
  });

  it("falls back to same-tab navigation when the popup is blocked", async () => {
    authFetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          publicId: "HOST-ABCDEF0123456789ABCDEF01",
          slug: "alexander-samantha-a1b2c3",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    const openSpy = makeOpenSpy(null);
    vi.stubGlobal("open", openSpy);
    const assignSpy = vi.fn();
    vi.stubGlobal("location", { assign: assignSpy, href: "" });

    clickPreview();

    await waitFor(() => expect(assignSpy).toHaveBeenCalledTimes(1));
    expect(assignSpy.mock.calls[0]![0]).toBe(
      "http://localhost:4321/cire/invite?slug=alexander-samantha-a1b2c3&code=HOST-ABCDEF0123456789ABCDEF01&envelope=1",
    );
    expect(toastErrorSpy).not.toHaveBeenCalled();
  });

  it("redirects to login on 401 and closes the blank tab (no orphan)", async () => {
    authFetchMock.mockResolvedValue(new Response(null, { status: 401 }));
    const win = makeFakeWindow();
    const openSpy = makeOpenSpy(win);
    vi.stubGlobal("open", openSpy);

    clickPreview();

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(win.location.href).toBe("");
    expect(toastErrorSpy).not.toHaveBeenCalled();
  });

  it("toasts an error on a non-ok response and closes the blank tab", async () => {
    authFetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const win = makeFakeWindow();
    const openSpy = makeOpenSpy(win);
    vi.stubGlobal("open", openSpy);

    clickPreview();

    await waitFor(() => expect(toastErrorSpy).toHaveBeenCalledTimes(1));
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(win.location.href).toBe("");
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("redirects to login when the session is expired (AuthExpiredError) and closes the tab", async () => {
    authFetchMock.mockRejectedValue(new Error("AuthExpiredError: token expired"));
    const win = makeFakeWindow();
    const openSpy = makeOpenSpy(win);
    vi.stubGlobal("open", openSpy);

    clickPreview();

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(toastErrorSpy).not.toHaveBeenCalled();
  });

  it("toasts an error on a generic network failure and closes the tab", async () => {
    authFetchMock.mockRejectedValue(new Error("network down"));
    const win = makeFakeWindow();
    const openSpy = makeOpenSpy(win);
    vi.stubGlobal("open", openSpy);

    clickPreview();

    await waitFor(() => expect(toastErrorSpy).toHaveBeenCalledTimes(1));
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("does not crash on failure when the popup was blocked (null window)", async () => {
    authFetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    const openSpy = makeOpenSpy(null);
    vi.stubGlobal("open", openSpy);

    clickPreview();

    await waitFor(() => expect(toastErrorSpy).toHaveBeenCalledTimes(1));
    expect(redirectSpy).not.toHaveBeenCalled();
  });
});
