import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authFetch = vi.fn<(url: string) => Promise<Response>>();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("@shared/toast", () => ({ toast }));
const downloadBlob = vi.fn();
vi.mock("../../src/lib/download", () => ({
  downloadBlob: (name: string, blob: Blob) => downloadBlob(name, blob),
}));
const redirectToLogin = vi.fn();
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return { ...actual, redirectToLogin: () => redirectToLogin() };
});

import LockedExport from "../../src/components/LockedExport";
import { LOCKED_EXPORTS } from "../../src/lib/locked-exports";
import { __resetModuleRowsStore } from "../../src/lib/module-rows-store";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const COUNTS = json({ budgetLines: 2, tasks: 0, gifts: 0 });

function answer(
  rows: () => Response | Promise<Response>,
  file: () => Response | Promise<Response>,
) {
  authFetch.mockImplementation(async (url: string) =>
    url.endsWith("/module-rows") ? rows() : file(),
  );
}

const show = () =>
  render(() => (
    <LockedExport weddingId="wed_1" weddingSlug="our-day" spec={LOCKED_EXPORTS.budget} />
  ));

beforeEach(() => {
  authFetch.mockReset();
  downloadBlob.mockReset();
  redirectToLogin.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  __resetModuleRowsStore();
});
afterEach(() => cleanup());

describe("LockedExport", () => {
  describe("a session that has ended", () => {
    it("sends the owner to sign in when the count is refused, and offers nothing", async () => {
      answer(
        () => json({ error: "unauthorised" }, 401),
        () => new Response("x"),
      );
      show();
      await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("button", { name: "Download as CSV" })).toBeNull();
    });

    it("sends the owner to sign in when the file is refused, and says nothing else", async () => {
      answer(
        () => COUNTS.clone(),
        () => json({ error: "unauthorised" }, 401),
      );
      show();
      fireEvent.click(await screen.findByRole("button", { name: "Download as CSV" }));
      await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
      expect(toast.error).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
    });

    it("treats an expired-session rejection the same way", async () => {
      answer(
        () => COUNTS.clone(),
        () => Promise.reject({ _tag: "AuthExpiredError" }),
      );
      show();
      fireEvent.click(await screen.findByRole("button", { name: "Download as CSV" }));
      await waitFor(() => expect(redirectToLogin).toHaveBeenCalledTimes(1));
      expect(toast.error).not.toHaveBeenCalled();
      expect(downloadBlob).not.toHaveBeenCalled();
    });
  });

  it("says the seating file holds the first 4,000 seats when the wedding has more, and not at 4,000", async () => {
    const seating = (seats: number) => {
      cleanup();
      __resetModuleRowsStore();
      answer(
        () => json({ budgetLines: 0, tasks: 0, gifts: 0, seats }),
        () => new Response("x"),
      );
      render(() => (
        <LockedExport weddingId="wed_1" weddingSlug="our-day" spec={LOCKED_EXPORTS.seating} />
      ));
    };
    seating(4512);
    expect(
      await screen.findByText(
        "Your 4512 seating entries are still here. The file holds the first 4,000, each event's plan in use first.",
      ),
    ).toBeTruthy();
    seating(4000);
    expect(await screen.findByText("Your 4000 seating entries are still here.")).toBeTruthy();
  });

  it("asks for the file once however often it is tapped while it downloads", async () => {
    let settle: (res: Response) => void = () => {};
    answer(
      () => COUNTS.clone(),
      () => new Promise<Response>((resolve) => (settle = resolve)),
    );
    show();
    const button = await screen.findByRole("button", { name: "Download as CSV" });
    fireEvent.click(button);
    fireEvent.click(button);

    const busy = await screen.findByRole("button", { name: "Downloading…" });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    const fileRequests = () =>
      authFetch.mock.calls.filter(([url]) => String(url).endsWith("/budget.csv"));
    expect(fileRequests()).toHaveLength(1);

    settle(new Response("Kind\r\n"));
    expect(await screen.findByRole("button", { name: "Download as CSV" })).toBeTruthy();
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(fileRequests()).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledWith("Budget downloaded");
  });

  it.each([
    [429, "Too many downloads. Wait a minute and try again."],
    [500, "Budget download failed. Try again."],
  ])("says why a file answered %i was not saved", async (status, words) => {
    answer(
      () => COUNTS.clone(),
      () => json({ error: "refused" }, status),
    );
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Download as CSV" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(words));
    expect(downloadBlob).not.toHaveBeenCalled();
  });
});
