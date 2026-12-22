import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const emailLinkClientMock = vi.hoisted(() => ({
  candidates: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("../../src/lib/authClients", () => ({
  emailLinkClient: emailLinkClientMock,
}));

import {
  captureEmailLinkSecret,
  clearEmailLinkSecret,
  emailLinkSecret,
} from "../../src/lib/email-link";
import { VerifyEmailLinkPage } from "../../src/pages/VerifyEmailLinkPage";

const REQUEST_ID = "signup_0123456789ab";
const SECRET = "a".repeat(64);

function renderVerify(path = `/verify/${REQUEST_ID}`) {
  return renderAt(path, [{ path: "/verify/:requestId", component: VerifyEmailLinkPage }]);
}

describe("VerifyEmailLinkPage secret lifecycle", () => {
  beforeEach(() => {
    sessionStorage.clear();
    clearEmailLinkSecret();
    emailLinkClientMock.candidates.mockReset();
    emailLinkClientMock.confirm.mockReset();
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    clearEmailLinkSecret();
  });

  it("keeps the secret across transient read failures and ready state, then clears it after confirmation", async () => {
    window.history.replaceState(null, "", `/verify/${REQUEST_ID}#${SECRET}`);
    captureEmailLinkSecret();

    emailLinkClientMock.candidates
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce({ status: "ready", candidates: ["12", "47", "89"] });
    emailLinkClientMock.confirm.mockResolvedValue("confirmed");

    renderVerify();

    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
    expect(emailLinkSecret(REQUEST_ID)).toBe(SECRET);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "47" })).toBeTruthy());
    expect(emailLinkSecret(REQUEST_ID)).toBe(SECRET);

    fireEvent.click(screen.getByRole("button", { name: "47" }));
    await waitFor(() =>
      expect(emailLinkClientMock.confirm).toHaveBeenCalledWith(REQUEST_ID, {
        linkSecret: SECRET,
        pick: "47",
      }),
    );
    expect(emailLinkSecret(REQUEST_ID)).toBeNull();
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();
  });

  it("keeps the secret when a confirm gets no answer, and Try again sends it with the number picked", async () => {
    window.history.replaceState(null, "", `/verify/${REQUEST_ID}#${SECRET}`);
    captureEmailLinkSecret();
    emailLinkClientMock.candidates.mockResolvedValue({
      status: "ready",
      candidates: ["12", "47", "89"],
    });
    emailLinkClientMock.confirm
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce("confirmed");
    renderVerify();

    fireEvent.click(await screen.findByRole("button", { name: "47" }));
    await screen.findByRole("alert");
    expect(emailLinkSecret(REQUEST_ID)).toBe(SECRET);
    expect(sessionStorage.getItem("osn.verify.link")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Confirmed" });
    const sent = [REQUEST_ID, { linkSecret: SECRET, pick: "47" }];
    expect(emailLinkClientMock.confirm.mock.calls).toEqual([sent, sent]);
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();
  });

  it("clears the secret immediately when candidates returns a terminal status or on unmount", async () => {
    window.history.replaceState(null, "", `/verify/${REQUEST_ID}#${SECRET}`);
    captureEmailLinkSecret();
    emailLinkClientMock.candidates.mockResolvedValue({ status: "expired" });

    renderVerify();

    await waitFor(() => expect(emailLinkClientMock.candidates).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(emailLinkSecret(REQUEST_ID)).toBeNull());
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();

    cleanup();
    window.history.replaceState(null, "", `/verify/${REQUEST_ID}#${SECRET}`);
    captureEmailLinkSecret();
    emailLinkClientMock.candidates.mockReturnValue(new Promise(() => {}));

    renderVerify();
    await waitFor(() => expect(emailLinkClientMock.candidates).toHaveBeenCalledTimes(2));
    expect(emailLinkSecret(REQUEST_ID)).toBe(SECRET);

    cleanup();
    expect(emailLinkSecret(REQUEST_ID)).toBeNull();
    expect(sessionStorage.getItem("osn.verify.link")).toBeNull();
  });
});
