import { SessionsView } from "@osn/auth-ui/SessionsView";
import type { SessionsClient } from "@osn/client";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/App.css";

const failing = {
  list: () => Promise.reject(new Error("offline")),
  revoke: () => Promise.resolve({ revokedSelf: false }),
  revokeAllOther: () => Promise.resolve({}),
} as unknown as SessionsClient;

const inert = (el: Element) => el.closest("[inert]") !== null;

afterEach(() => cleanup());

describe("a list that failed to load, behind the dialog its page opens", () => {
  it("keeps the failure announced and puts its Try again out of reach", async () => {
    render(() => <SessionsView client={failing} />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    const words = screen.getByText(/Your sessions didn't load\./);

    await userEvent.click(screen.getByRole("button", { name: "Sign out everywhere else" }));
    await waitFor(() => expect(inert(screen.getByRole("button", { name: "Cancel" }))).toBe(false));

    await waitFor(() => expect(inert(retry)).toBe(true));
    expect(inert(words)).toBe(false);
    expect(words.closest('[role="alert"]')?.textContent).toContain("Your sessions didn't load.");
    expect(words.closest('[role="alert"]')?.textContent).not.toContain("Try again");
  });
});
