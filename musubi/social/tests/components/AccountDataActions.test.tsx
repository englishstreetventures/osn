// @vitest-environment happy-dom
import { AccountError } from "@osn/client";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "Download my data" and "Send me a link": each limit reached says when to
 * try again, the download steps up for `account_export` first, and the file
 * takes the server's name, else Musubi's own.
 */

const mocks = vi.hoisted(() => ({
  exportAccount: vi.fn(),
  sendDataLink: vi.fn(),
  saveFile: vi.fn(),
  stepUps: [] as string[],
}));

vi.mock("../../src/lib/authClients", () => ({
  accountClient: { exportAccount: mocks.exportAccount, sendDataLink: mocks.sendDataLink },
}));
vi.mock("../../src/lib/save-file", () => ({ saveFile: mocks.saveFile }));
vi.mock("../../src/components/StepUpSheet", () => ({
  default: (props: { purpose: string; onToken: (token: { token: string }) => void }) => {
    mocks.stepUps.push(props.purpose);
    queueMicrotask(() => props.onToken({ token: "tok-export" }));
    return null;
  },
}));

import { AccountDataActions } from "../../src/components/AccountDataActions";

const PLANTED = "PLANTED server text";

beforeEach(() => {
  mocks.exportAccount.mockReset();
  mocks.sendDataLink.mockReset();
  mocks.saveFile.mockReset();
  mocks.stepUps.length = 0;
  vi.spyOn(toast, "success");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("<AccountDataActions />", () => {
  it("steps up, downloads, and saves under Musubi's name when the server's cannot be read", async () => {
    const blob = new Blob(["{}\n"]);
    mocks.exportAccount.mockResolvedValue({ blob, fileName: null });
    render(() => <AccountDataActions />);
    fireEvent.click(screen.getByRole("button", { name: "Download my data" }));

    await waitFor(() => expect(mocks.saveFile).toHaveBeenCalledOnce());
    expect(mocks.stepUps).toEqual(["account_export"]);
    expect(mocks.exportAccount).toHaveBeenCalledWith({ stepUpToken: "tok-export" });
    expect(mocks.saveFile).toHaveBeenCalledWith(blob, "musubi-account-export.ndjson");
  });

  // Each refusal is a line above the two buttons: a limit reached says when
  // to try again, anything else the lead and the copy map's sentence; never
  // the server's own words, and never a toast.
  it.each([
    [
      "Download my data",
      429,
      () => mocks.exportAccount,
      "rate_limited",
      "You can download your data once a day. Try again tomorrow.",
    ],
    [
      "Download my data",
      500,
      () => mocks.exportAccount,
      "internal_error",
      "Couldn't download your data. Something went wrong on our side. Try again.",
    ],
    [
      "Send me a link",
      429,
      () => mocks.sendDataLink,
      "rate_limited",
      "You can ask for three links a day. Try again tomorrow.",
    ],
    [
      "Send me a link",
      500,
      () => mocks.sendDataLink,
      "internal_error",
      "Couldn't send the link. Something went wrong on our side. Try again.",
    ],
  ] as const)(
    "says a refused %s at %i above the buttons",
    async (label, status, call, code, line) => {
      call().mockRejectedValue(new AccountError(PLANTED, status, code));
      const toastError = vi.spyOn(toast, "error");
      render(() => <AccountDataActions />);
      const button = screen.getByRole("button", { name: label });
      fireEvent.click(button);

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(line);
      expect(alert.textContent).not.toContain(PLANTED);
      expect(alert.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(mocks.saveFile).not.toHaveBeenCalled();
      expect(toastError).not.toHaveBeenCalled();
    },
  );

  it("clears the line as either button is pressed again", async () => {
    mocks.sendDataLink.mockRejectedValueOnce(new AccountError(PLANTED, 500, "internal_error"));
    mocks.exportAccount.mockReturnValue(new Promise(() => {}));
    render(() => <AccountDataActions />);
    fireEvent.click(screen.getByRole("button", { name: "Send me a link" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Download my data" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
