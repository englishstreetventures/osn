import { AuthContext } from "@osn/client/solid";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it } from "vitest";
import { commands } from "vitest/browser";

import "../../src/App.css";
import { SignUp } from "../../src/components/SignUp";

const never = () => new Promise<never>(() => {});
const auth = { session: () => null, profiles: () => null, adoptSession: never };

function open() {
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext value={auth as any}>
      <SignUp
        host="page"
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the form asks nothing of it here
        client={{ checkHandle: never } as any}
        productName="Musubi"
        legal={{ termsHref: "/terms", privacyHref: "/privacy" }}
        onCancel={() => {}}
      />
    </AuthContext>
  ));
}

afterEach(async () => {
  cleanup();
  await commands.restoreRequests();
});

it("asks for a form that did not load again on the next opening, then opens at once", async () => {
  await commands.failRequests("/auth-ui/src/Register.tsx");
  open();
  await waitFor(() => expect(screen.getByRole("alert")).toBeDefined());

  cleanup();
  await commands.restoreRequests();
  open();
  await waitFor(() => expect(screen.getByLabelText("Email")).toBeDefined());

  cleanup();
  open();
  expect(document.querySelector("[aria-busy]")).toBeNull();
  expect(screen.getByLabelText("Email")).toBeDefined();
});
