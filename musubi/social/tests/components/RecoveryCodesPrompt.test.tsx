// @vitest-environment happy-dom
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal, type Accessor } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The prompt's whole job is knowing when to keep quiet. It offers recovery-code
 * setup to an account that has never generated a set, and to nobody else — so
 * every case below is a case where it must not render, plus the one where it
 * must.
 *
 * `getRecoveryCodesStatus` is stubbed: what is under test is the decision, not
 * the client, which has its own tests in `@osn/client`.
 */

const client = vi.hoisted(() => ({
  getRecoveryCodesStatus: vi.fn(),
}));

vi.mock("../../src/lib/authClients", () => ({ recoveryClient: client }));

import { RecoveryCodesPrompt } from "../../src/components/RecoveryCodesPrompt";
import { markRecoveryCodesSaved } from "../../src/lib/recovery-codes-prompt";

const HEADING = "Set up recovery codes";

function renderPrompt(profileId: Accessor<string>, path = "/") {
  const history = createMemoryHistory();
  history.set({ value: path });
  return render(() => (
    <MemoryRouter history={history}>
      <Route path="*" component={() => <RecoveryCodesPrompt profileId={profileId()} />} />
    </MemoryRouter>
  ));
}

beforeEach(() => {
  localStorage.clear();
  client.getRecoveryCodesStatus.mockReset();
});

afterEach(() => cleanup());

describe("<RecoveryCodesPrompt />", () => {
  it("offers setup when the account has never generated a set", async () => {
    client.getRecoveryCodesStatus.mockResolvedValue({ active: 0, total: 0, generatedAt: null });
    renderPrompt(() => "prof_1");

    expect(await screen.findByText(HEADING)).toBeTruthy();
    const link = screen.getByRole("link", { name: "Go to Security settings" });
    expect(link.getAttribute("href")).toBe("/settings#security");
  });

  it("stays quiet for an account that already has codes", async () => {
    const answer = Promise.withResolvers<{ active: number; total: number; generatedAt: number }>();
    client.getRecoveryCodesStatus.mockReturnValue(answer.promise);
    renderPrompt(() => "prof_1");
    expect(client.getRecoveryCodesStatus).toHaveBeenCalledTimes(1);

    // The status resource took this promise at render, so it has settled by
    // the time the test resumes from it; the flush lets the render it causes
    // run before the check.
    answer.resolve({ active: 7, total: 10, generatedAt: 1_750_000_000 });
    await answer.promise;
    await Promise.resolve();
    expect(screen.queryByText(HEADING)).toBeNull();
  });

  it("stays quiet, and reaches no network, once dismissed on this device", async () => {
    localStorage.setItem("musubi:recovery-codes-prompt-dismissed:prof_1", "1");
    client.getRecoveryCodesStatus.mockResolvedValue({ active: 0, total: 0, generatedAt: null });
    renderPrompt(() => "prof_1");

    await Promise.resolve();
    expect(screen.queryByText(HEADING)).toBeNull();
    // A dismissed prompt must not spend a slot on a 30/min per-IP endpoint on
    // every page load for the rest of the account's life.
    expect(client.getRecoveryCodesStatus).not.toHaveBeenCalled();
  });

  it("hides on dismissal and records it for the signed-in profile", async () => {
    client.getRecoveryCodesStatus.mockResolvedValue({ active: 0, total: 0, generatedAt: null });
    renderPrompt(() => "prof_1");

    (await screen.findByRole("button", { name: "Dismiss" })).click();

    // The hide settles a tick after the click: dismissing empties the status
    // resource's source, and the resource leaves its ready state on the
    // microtask that follows.
    await waitFor(() => expect(screen.queryByText(HEADING)).toBeNull());
    expect(localStorage.getItem("musubi:recovery-codes-prompt-dismissed:prof_1")).toBe("1");
  });

  it("renders nothing when the status cannot be read", async () => {
    // A rate limit or a dropped connection must not turn into an offer of
    // codes to somebody who already has them — nor into a thrown resource, in
    // a component that renders in the application shell.
    const answer = Promise.withResolvers<never>();
    client.getRecoveryCodesStatus.mockReturnValue(answer.promise);
    renderPrompt(() => "prof_1");
    expect(client.getRecoveryCodesStatus).toHaveBeenCalledTimes(1);

    answer.reject(new Error("Request failed: 429"));
    await answer.promise.catch(() => undefined);
    await Promise.resolve();
    expect(screen.queryByText(HEADING)).toBeNull();
  });

  it("asks the profile that is signed in now, not the one that was", async () => {
    // Switching profile swaps the profile id without remounting anything:
    // `Show` in the shell compares truthiness only. Read once at mount, this
    // would show profile A's answer — and A's dismissal — to profile B.
    localStorage.setItem("musubi:recovery-codes-prompt-dismissed:prof_1", "1");
    client.getRecoveryCodesStatus.mockResolvedValue({ active: 0, total: 0, generatedAt: null });

    const [profileId, setProfileId] = createSignal("prof_1");
    renderPrompt(profileId);

    await Promise.resolve();
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(client.getRecoveryCodesStatus).not.toHaveBeenCalled();

    setProfileId("prof_2");

    expect(await screen.findByText(HEADING)).toBeTruthy();
    expect(client.getRecoveryCodesStatus).toHaveBeenCalledTimes(1);
  });

  it("keeps quiet on every Settings tab, and only there", async () => {
    const answer = Promise.withResolvers<{ active: number; total: number; generatedAt: null }>();
    client.getRecoveryCodesStatus.mockReturnValueOnce(answer.promise);
    client.getRecoveryCodesStatus.mockResolvedValue({ active: 0, total: 0, generatedAt: null });
    renderPrompt(() => "prof_1", "/settings#account");
    expect(client.getRecoveryCodesStatus).toHaveBeenCalledTimes(1);
    answer.resolve({ active: 0, total: 0, generatedAt: null });
    await answer.promise;
    await Promise.resolve();
    expect(screen.queryByText(HEADING)).toBeNull();
    cleanup();

    renderPrompt(() => "prof_1", "/settings/delete-account");
    expect(await screen.findByText(HEADING)).toBeTruthy();
  });

  it("goes for the profile that saved a set, and stays for another", async () => {
    client.getRecoveryCodesStatus.mockResolvedValue({ active: 0, total: 0, generatedAt: null });
    const [profileId, setProfileId] = createSignal("prof_saved");
    renderPrompt(profileId);
    expect(await screen.findByText(HEADING)).toBeTruthy();

    markRecoveryCodesSaved("prof_saved");
    await waitFor(() => expect(screen.queryByText(HEADING)).toBeNull());

    setProfileId("prof_other");
    expect(await screen.findByText(HEADING)).toBeTruthy();
  });
});
