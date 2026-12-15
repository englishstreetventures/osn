import { LoadFailed } from "@osn/auth-ui/LoadFailed";
import { SessionsView } from "@osn/auth-ui/SessionsView";
import type { SessionsClient } from "@osn/client";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@shared/ui/ui/dialog";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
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

  it("puts a Try again that comes back while the dialog is open out of reach too", async () => {
    const [retrying, setRetrying] = createSignal(true);
    const [open, setOpen] = createSignal(false);
    render(() => (
      <>
        <button type="button">Elsewhere on the page</button>
        <LoadFailed
          lead="Your sessions didn't load."
          error={new Error("offline")}
          onRetry={() => {}}
          retrying={retrying()}
        />
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>Sign out everywhere else?</DialogTitle>
            <DialogClose>Cancel</DialogClose>
          </DialogContent>
        </Dialog>
      </>
    ));
    const words = screen.getByText(/Your sessions didn't load\./);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

    setOpen(true);
    await waitFor(() => expect(inert(screen.getByRole("button", { name: "Cancel" }))).toBe(false));
    await waitFor(() =>
      expect(
        inert(screen.getByRole("button", { name: "Elsewhere on the page", hidden: true })),
      ).toBe(true),
    );

    setRetrying(false);
    const retry = await screen.findByRole("button", { name: "Try again", hidden: true });
    expect(inert(retry)).toBe(true);
    expect(inert(words)).toBe(false);
  });
});
