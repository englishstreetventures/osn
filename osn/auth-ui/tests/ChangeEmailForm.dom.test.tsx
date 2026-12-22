import type { AccountClient, StepUpClient } from "@osn/client";
import { epochMilliseconds } from "@shared/temporal/now";
import { render, cleanup, screen, fireEvent, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { ChangeEmailForm } from "../src/ChangeEmailForm";
import { dialogDescription } from "./helpers/dialog";
import { DETAILS, WAIT, alertsText, apiError } from "./helpers/errors";
import { reloadTab } from "./helpers/reload";

interface AccountStub {
  changeEmailBegin: ReturnType<typeof vi.fn>;
  changeEmailStatus: ReturnType<typeof vi.fn>;
  changeEmailResend: ReturnType<typeof vi.fn>;
  changeEmailComplete: ReturnType<typeof vi.fn>;
}
interface StepUpStub {
  passkeyBegin: ReturnType<typeof vi.fn>;
  passkeyComplete: ReturnType<typeof vi.fn>;
  emailBegin: ReturnType<typeof vi.fn>;
  emailStatus: ReturnType<typeof vi.fn>;
  emailResend: ReturnType<typeof vi.fn>;
}

const CHANGE_REQUEST = {
  requestId: "emailchange_0123456789ab",
  claimSecret: "a".repeat(64),
  pairingCode: "42",
  expiresAt: 1_900_000_000,
};
const STEP_UP_REQUEST = {
  requestId: "stepup_0123456789ab",
  claimSecret: "b".repeat(64),
  pairingCode: "47",
  expiresAt: 1_900_000_000,
};

describe("ChangeEmailForm", () => {
  let account: AccountStub;
  let stepUp: StepUpStub;

  beforeEach(() => {
    sessionStorage.clear();
    account = {
      changeEmailBegin: vi.fn(),
      changeEmailStatus: vi.fn(),
      changeEmailResend: vi.fn(),
      changeEmailComplete: vi.fn(),
    };
    stepUp = {
      passkeyBegin: vi.fn(),
      passkeyComplete: vi.fn(),
      emailBegin: vi.fn(),
      emailStatus: vi.fn(),
      emailResend: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
  });

  function mount(onChanged?: (email: string) => void) {
    render(() => (
      <ChangeEmailForm
        accountClient={account as unknown as AccountClient}
        stepUpClient={stepUp as unknown as StepUpClient}
        onChanged={onChanged}
      />
    ));
  }

  async function toStepUp() {
    account.changeEmailBegin.mockResolvedValue(CHANGE_REQUEST);
    account.changeEmailStatus.mockResolvedValue({ status: "confirmed" });
    stepUp.emailBegin.mockResolvedValue(STEP_UP_REQUEST);
    stepUp.emailStatus.mockResolvedValue({
      status: "complete",
      token: { token: "eyJsu", expiresIn: 300 },
    });
    fireEvent.input(screen.getByLabelText("New email"), { target: { value: "next@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));
    await screen.findByRole("heading", { name: "Check your email" });
    expect(screen.getByText("42")).toBeTruthy();
    window.dispatchEvent(new Event("focus"));
    flush();
    fireEvent.click(
      await screen.findByRole("button", { name: /Email a link to my current address/ }),
    );
    await screen.findByText("47");
    expect(document.body.textContent).toContain("your current email address");
    window.dispatchEvent(new Event("focus"));
    flush();
  }

  it("says why on the step-up sheet once the new address is confirmed", async () => {
    account.changeEmailBegin.mockResolvedValue(CHANGE_REQUEST);
    account.changeEmailStatus.mockResolvedValue({ status: "confirmed" });
    mount();
    fireEvent.input(screen.getByLabelText("New email"), { target: { value: "next@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));
    await screen.findByRole("heading", { name: "Check your email" });
    window.dispatchEvent(new Event("focus"));
    flush();
    expect(await dialogDescription("Confirm it's you")).toBe(
      "To change your email, confirm it's you.",
    );
  });

  it("runs the full begin → confirmed link → step-up → complete happy path", async () => {
    account.changeEmailComplete.mockResolvedValue({ email: "next@example.com" });
    const onChanged = vi.fn();
    mount(onChanged);
    await toStepUp();

    await waitFor(() =>
      expect(account.changeEmailComplete).toHaveBeenCalledWith({
        requestId: CHANGE_REQUEST.requestId,
        claimSecret: CHANGE_REQUEST.claimSecret,
        stepUpToken: "eyJsu",
      }),
    );
    expect(account.changeEmailBegin).toHaveBeenCalledWith({ newEmail: "next@example.com" });
    expect(stepUp.emailBegin).toHaveBeenCalledWith({ purpose: "email_change" });
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("next@example.com"));
    expect(sessionStorage.getItem("osn.email_change.pending")).toBeNull();
  });

  describe("a link that has expired", () => {
    const WAIT_KEY = "osn.email_change.pending";

    async function waitOnLink() {
      account.changeEmailBegin.mockResolvedValue({
        ...CHANGE_REQUEST,
        expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
      });
      mount();
      fireEvent.input(screen.getByLabelText("New email"), {
        target: { value: "next@example.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));
      await screen.findByRole("heading", { name: "Check your email" });
      expect(sessionStorage.getItem(WAIT_KEY)).not.toBeNull();
    }

    it("leaves nothing to come back to when a poll says so", async () => {
      account.changeEmailStatus.mockResolvedValue({ status: "expired" });
      await waitOnLink();
      window.dispatchEvent(new Event("focus"));
      flush();
      expect(await screen.findByRole("button", { name: "Send a new link" })).toBeTruthy();
      expect(sessionStorage.getItem(WAIT_KEY)).toBeNull();
    });

    it("leaves nothing to come back to when Resend says so", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date", "Temporal"] });
      try {
        account.changeEmailStatus.mockReturnValue(new Promise(() => {}));
        account.changeEmailResend.mockResolvedValue({ status: "expired" });
        await waitOnLink();
        vi.advanceTimersByTime(121_000);
        flush();
        fireEvent.click(await screen.findByRole("button", { name: "Resend link" }));
        expect(await screen.findByRole("button", { name: "Send a new link" })).toBeTruthy();
        expect(sessionStorage.getItem(WAIT_KEY)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it.each([
    ["a refusal", apiError("PLANTED-begin"), DETAILS, "true"],
    ["a 429", apiError("PLANTED-begin-429", 429, "rate_limited"), WAIT, null],
  ])(
    "reads %s to send the link under the email field, tied to it",
    async (_, error, sentence, invalid) => {
      account.changeEmailBegin.mockRejectedValue(error);
      mount();
      const emailInput = screen.getByLabelText("New email");
      fireEvent.input(emailInput, { target: { value: "next@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(sentence);
      expect(alertsText()).not.toContain("PLANTED");
      expect(emailInput.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
      expect(emailInput.getAttribute("aria-invalid")).toBe(invalid);
      expect(alert.closest("label")).toBeNull();
    },
  );

  it("keeps Send a link busy, not disabled, while it sends", async () => {
    account.changeEmailBegin.mockReturnValue(new Promise(() => {}));
    mount();
    fireEvent.input(screen.getByLabelText("New email"), { target: { value: "next@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));
    const sending = await screen.findByRole("button", { name: "Sending…" });
    expect(sending.getAttribute("aria-busy")).toBe("true");
    expect((sending as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(sending);
    await Promise.resolve();
    expect(account.changeEmailBegin).toHaveBeenCalledTimes(1);
  });

  it("shows a refused complete error without restarting polling or reopening step-up", async () => {
    account.changeEmailComplete.mockRejectedValue(
      apiError("PLANTED-complete-429", 429, "rate_limited"),
    );
    mount();
    await toStepUp();
    await waitFor(() => expect(account.changeEmailComplete).toHaveBeenCalledTimes(1));
    const statusCallsAfterConfirm = account.changeEmailStatus.mock.calls.length;

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(WAIT);
    expect(document.body.textContent).not.toContain("PLANTED");
    expect(screen.queryByRole("dialog")).toBeNull();

    window.dispatchEvent(new Event("focus"));
    flush();
    await Promise.resolve();
    expect(account.changeEmailStatus).toHaveBeenCalledTimes(statusCallsAfterConfirm);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await dialogDescription("Confirm it's you")).toBe(
      "To change your email, confirm it's you.",
    );
  });

  it("keeps the confirmed new email retryable when the step-up dialog is cancelled", async () => {
    account.changeEmailBegin.mockResolvedValue(CHANGE_REQUEST);
    account.changeEmailStatus.mockResolvedValue({ status: "confirmed" });
    mount();
    fireEvent.input(screen.getByLabelText("New email"), { target: { value: "next@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));
    await screen.findByRole("heading", { name: "Check your email" });
    window.dispatchEvent(new Event("focus"));
    flush();

    expect(await dialogDescription("Confirm it's you")).toBe(
      "To change your email, confirm it's you.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const retry = await screen.findByRole("button", { name: "Confirm it's you" });
    expect(document.body.textContent).toContain("next@example.com");

    fireEvent.click(retry);
    expect(await dialogDescription("Confirm it's you")).toBe(
      "To change your email, confirm it's you.",
    );
  });

  it("returns focus to the New email input when Start again is pressed from the confirmed state", async () => {
    account.changeEmailBegin.mockResolvedValue(CHANGE_REQUEST);
    account.changeEmailStatus.mockResolvedValue({ status: "confirmed" });
    mount();
    fireEvent.input(screen.getByLabelText("New email"), { target: { value: "next@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));
    await screen.findByRole("heading", { name: "Check your email" });
    window.dispatchEvent(new Event("focus"));
    flush();

    expect(await dialogDescription("Confirm it's you")).toBe(
      "To change your email, confirm it's you.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start again" }));

    const input = await screen.findByLabelText("New email");
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("does not restart polling when a resend resolves after polling already advanced to step-up", async () => {
    vi.useFakeTimers();
    try {
      let resolveResend!: (value: { status: "sent" }) => void;
      account.changeEmailBegin.mockResolvedValue(CHANGE_REQUEST);
      account.changeEmailStatus.mockResolvedValue({ status: "pending" });
      account.changeEmailResend.mockReturnValue(
        new Promise<{ status: "sent" }>((resolve) => {
          resolveResend = resolve;
        }),
      );
      mount();
      fireEvent.input(screen.getByLabelText("New email"), {
        target: { value: "next@example.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));
      await vi.advanceTimersByTimeAsync(121_000);
      flush();

      fireEvent.click(screen.getByRole("button", { name: "Resend link" }));
      account.changeEmailStatus.mockResolvedValue({ status: "confirmed" });
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(0);
      flush();

      expect(screen.getByRole("dialog")).toBeTruthy();
      const statusCallsAtStepUp = account.changeEmailStatus.mock.calls.length;

      resolveResend({ status: "sent" });
      await vi.advanceTimersByTimeAsync(10_000);
      flush();

      expect(account.changeEmailStatus).toHaveBeenCalledTimes(statusCallsAtStepUp);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resumes an active email-change wait after a reload without storing the pairing code", async () => {
    account.changeEmailBegin.mockResolvedValue({
      ...CHANGE_REQUEST,
      expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
    });
    account.changeEmailStatus.mockResolvedValue({ status: "pending", pairingCode: "92" });

    mount();
    fireEvent.input(screen.getByLabelText("New email"), {
      target: { value: "next@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send a link/ }));
    await screen.findByRole("heading", { name: "Check your email" });

    const stored = sessionStorage.getItem("osn.email_change.pending");
    expect(stored).not.toBeNull();
    expect(Object.values(JSON.parse(stored!))).not.toContain(CHANGE_REQUEST.pairingCode);

    reloadTab();
    mount();

    expect(screen.getByRole("heading", { name: "Check your email" })).toBeTruthy();
    await waitFor(() =>
      expect(account.changeEmailStatus).toHaveBeenCalledWith({
        requestId: CHANGE_REQUEST.requestId,
        claimSecret: CHANGE_REQUEST.claimSecret,
      }),
    );
    await waitFor(() => expect(document.body.textContent).toContain("92"));

    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(sessionStorage.getItem("osn.email_change.pending")).toBeNull();
  });

  it("resumes step_up and confirmed phases after a reload, isolates by profileId, and drops corrupt or expired entries", async () => {
    const expiresAt = Math.floor(epochMilliseconds() / 1000) + 600;
    const saved = {
      email: "next@example.com",
      requestId: CHANGE_REQUEST.requestId,
      claimSecret: CHANGE_REQUEST.claimSecret,
      expiresAt,
      phase: "step_up" as const,
      profileId: "usr_alice",
    };

    const renderWithProfile = (profileId: string) =>
      render(() => (
        <ChangeEmailForm
          accountClient={account as unknown as AccountClient}
          stepUpClient={stepUp as unknown as StepUpClient}
          profileId={profileId}
        />
      ));

    sessionStorage.setItem("osn.email_change.pending", JSON.stringify(saved));
    renderWithProfile("usr_bob");
    expect(screen.getByLabelText("New email")).toBeTruthy();
    expect(sessionStorage.getItem("osn.email_change.pending")).toBeNull();
    cleanup();

    sessionStorage.setItem("osn.email_change.pending", JSON.stringify(saved));
    renderWithProfile("usr_alice");
    expect(await screen.findByRole("button", { name: "Confirm it's you" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    sessionStorage.setItem("osn.email_change.pending", JSON.stringify(saved));
    sessionStorage.setItem(
      "osn.step_up.pending",
      JSON.stringify({
        purpose: "email_change",
        profileId: "usr_alice",
        requestId: "stepup_0123456789ab",
        claimSecret: "s".repeat(64),
        expiresAt,
      }),
    );
    stepUp.emailStatus.mockResolvedValue({ status: "pending", pairingCode: "77" });
    renderWithProfile("usr_alice");
    expect(await dialogDescription("Confirm it's you")).toBe(
      "To change your email, confirm it's you.",
    );
    expect(screen.getByRole("heading", { name: "Check your email" })).toBeTruthy();
    cleanup();
    sessionStorage.clear();

    sessionStorage.setItem(
      "osn.email_change.pending",
      JSON.stringify({ ...saved, phase: "confirmed" }),
    );
    renderWithProfile("usr_alice");
    expect(await screen.findByRole("button", { name: "Confirm it's you" })).toBeTruthy();
    cleanup();

    sessionStorage.setItem("osn.email_change.pending", "{bad json");
    mount();
    expect(screen.getByLabelText("New email")).toBeTruthy();
    expect(sessionStorage.getItem("osn.email_change.pending")).toBeNull();
    cleanup();

    sessionStorage.setItem(
      "osn.email_change.pending",
      JSON.stringify({ ...saved, expiresAt: Math.floor(epochMilliseconds() / 1000) - 5 }),
    );
    mount();
    expect(screen.getByLabelText("New email")).toBeTruthy();
    expect(sessionStorage.getItem("osn.email_change.pending")).toBeNull();
  });

  const PENDING = "osn.email_change.pending";

  async function waitOnNewAddress() {
    account.changeEmailBegin.mockResolvedValue({
      ...CHANGE_REQUEST,
      expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
    });
    mount();
    fireEvent.input(screen.getByLabelText("New email"), { target: { value: "next@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send a link" }));
    await screen.findByRole("heading", { name: "Check your email" });
    expect(sessionStorage.getItem(PENDING)).not.toBeNull();
  }

  it("ends the wait when the person moves to another page", async () => {
    account.changeEmailStatus.mockResolvedValue({ status: "pending" });
    await waitOnNewAddress();
    cleanup();
    expect(sessionStorage.getItem(PENDING)).toBeNull();
    mount();
    expect(screen.getByLabelText("New email")).toBeTruthy();
  });

  it("stores nothing for an answer that lands after the form has gone", async () => {
    let confirm!: (value: unknown) => void;
    account.changeEmailStatus.mockReturnValue(new Promise((resolve) => (confirm = resolve)));
    await waitOnNewAddress();
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(account.changeEmailStatus).toHaveBeenCalledTimes(1));
    cleanup();
    confirm({ status: "confirmed" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sessionStorage.getItem(PENDING)).toBeNull();
  });

  it("stores nothing for a request that begins after the form has gone", async () => {
    let begin!: (value: unknown) => void;
    account.changeEmailBegin.mockReturnValue(new Promise((resolve) => (begin = resolve)));
    mount();
    fireEvent.input(screen.getByLabelText("New email"), { target: { value: "next@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send a link" }));
    cleanup();
    begin({ ...CHANGE_REQUEST, expiresAt: Math.floor(epochMilliseconds() / 1000) + 600 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sessionStorage.getItem(PENDING)).toBeNull();
  });

  it("changes the email for a resumed step-up only on a press", async () => {
    const expiresAt = Math.floor(epochMilliseconds() / 1000) + 600;
    sessionStorage.setItem(
      PENDING,
      JSON.stringify({
        email: "next@example.com",
        requestId: CHANGE_REQUEST.requestId,
        claimSecret: CHANGE_REQUEST.claimSecret,
        expiresAt,
        phase: "step_up",
      }),
    );
    sessionStorage.setItem(
      "osn.step_up.pending",
      JSON.stringify({
        purpose: "email_change",
        requestId: STEP_UP_REQUEST.requestId,
        claimSecret: STEP_UP_REQUEST.claimSecret,
        expiresAt,
      }),
    );
    stepUp.emailStatus.mockResolvedValue({
      status: "complete",
      token: { token: "eyJsu", expiresIn: 300 },
    });
    account.changeEmailComplete.mockResolvedValue({ email: "next@example.com" });
    mount();

    const go = await screen.findByRole("button", { name: "Continue" });
    expect(account.changeEmailComplete).not.toHaveBeenCalled();
    fireEvent.click(go);
    await waitFor(() =>
      expect(account.changeEmailComplete).toHaveBeenCalledWith({
        requestId: CHANGE_REQUEST.requestId,
        claimSecret: CHANGE_REQUEST.claimSecret,
        stepUpToken: "eyJsu",
      }),
    );
  });
});
