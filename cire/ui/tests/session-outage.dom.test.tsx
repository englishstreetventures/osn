import type { SessionFailureReason } from "@shared/rp-auth";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import SessionOutage from "../src/session-outage";

afterEach(cleanup);

const words = () => screen.getByRole("alert");
const action = () => screen.getByRole("button");
const named = (name: string) => screen.queryByRole("button", { name });

function held() {
  let release!: () => void;
  const until = new Promise<undefined>((resolve) => {
    release = () => resolve(undefined);
  });
  return { until, release };
}

function outage(
  initial: SessionFailureReason,
  onRetry: () => Promise<undefined> = async () => undefined,
) {
  const [reason, setReason] = createSignal<SessionFailureReason>(initial);
  render(() => <SessionOutage reason={reason()} onRetry={onRetry} />);
  return { setReason };
}

describe("SessionOutage", () => {
  it.each([
    ["network", "Error: Couldn't reach Cire. Check your connection and try again."],
    ["server", "Error: Cire is temporarily unavailable. Try again in a moment."],
    ["rate_limited", "Warning: Too many tries for now. Wait a minute, then try again."],
  ] as const)("says why the session could not be read: %s", (reason, said) => {
    outage(reason);
    expect(words().textContent).toBe(said);
    expect(named("Try again")).not.toBeNull();
  });

  it("keeps the notice, its words and its button through a check, and runs one check at a time", async () => {
    const check = held();
    const onRetry = vi.fn(() => check.until);
    outage("network", onRetry);
    const region = words();
    const said = region.lastElementChild;
    const button = action();
    button.focus();

    fireEvent.click(button);
    fireEvent.click(button);
    expect(named("Checking…")).toBe(button);
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    expect(words()).toBe(region);
    expect(region.lastElementChild).toBe(said);
    expect(said?.textContent).toMatch(/couldn't reach cire/i);

    check.release();
    await waitFor(() => expect(named("Try again")).toBe(button));
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(2));
  });

  it("puts new words in the same live region when a check fails again, so the failure is read out", async () => {
    outage("network");
    const region = words();
    const said = region.lastElementChild;
    fireEvent.click(action());
    await waitFor(() => expect(region.lastElementChild).not.toBe(said));
    expect(words()).toBe(region);
    expect(region.textContent).toMatch(/couldn't reach cire/i);
  });

  it("shows the reason a check found once the check ends, not before", async () => {
    const check = held();
    const { setReason } = outage("network", () => check.until);
    fireEvent.click(action());
    setReason("rate_limited");
    flush();
    expect(words().textContent).toMatch(/couldn't reach cire/i);
    check.release();
    await waitFor(() => expect(words().textContent).toMatch(/^warning: too many tries/i));
  });

  it("offers the retry again after a check that threw", async () => {
    const onRetry = vi.fn().mockResolvedValue(undefined);
    onRetry.mockRejectedValueOnce(new Error("probe"));
    outage("server", onRetry);
    fireEvent.click(action());
    await waitFor(() => expect(named("Try again")).not.toBeNull());
    fireEvent.click(action());
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(2));
  });
});
