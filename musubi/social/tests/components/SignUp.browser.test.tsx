import type { RegisterProps } from "@osn/auth-ui/Register";
import { AuthContext } from "@osn/client/solid";
import { Dialog } from "@shared/ui/ui/dialog";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/App.css";

const chunk = vi.hoisted(() => ({
  settle: { in: () => {}, failed: () => {} },
  hold(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      chunk.settle = { in: resolve, failed: () => reject(new Error("the chunk is gone")) };
    });
  },
}));

vi.mock("../../src/lib/sign-up", async () => ({
  Register: (await import("@osn/auth-ui/Register")).Register,
  signUpLoaded: () => false,
  loadSignUp: () => chunk.hold(),
  warmSignUp: () => {},
}));

import { ResponsiveDialogContent } from "../../src/components/ResponsiveDialogContent";
import { SignUp } from "../../src/components/SignUp";

const SHOTS = "../../../../e2e-artifacts/musubi-sign-up-loading";
const TITLE = "Create your Musubi account";
const never = () => new Promise<never>(() => {});

const auth = {
  sessionError: () => undefined,
  session: () => null,
  profiles: () => null,
  activeProfileId: () => null,
  adoptSession: never,
};
const onCancel = vi.fn();
const shared = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the form asks nothing of it here
  client: { checkHandle: never } as any,
  productName: "Musubi",
  legal: { termsHref: "/terms", privacyHref: "/privacy" },
  onCancel,
};

function open(host: RegisterProps["host"], turnstileSiteKey?: string) {
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext value={auth as any}>
      {host === "dialog" ? (
        <Dialog open>
          <ResponsiveDialogContent initialFocus="content">
            <SignUp
              host="dialog"
              {...shared}
              turnstileSiteKey={turnstileSiteKey}
              onSignIn={() => {}}
            />
          </ResponsiveDialogContent>
        </Dialog>
      ) : (
        <main class="mx-auto max-w-sm">
          <SignUp
            host="page"
            {...shared}
            turnstileSiteKey={turnstileSiteKey}
            cancelLabel="Sign in instead"
          />
        </main>
      )}
    </AuthContext>
  ));
}

async function settle() {
  await vi.waitFor(() => expect(document.querySelector("[data-starting-style]")).toBeNull());
  const ending = document
    .getAnimations()
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0));
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  onCancel.mockClear();
});
afterEach(async () => {
  cleanup();
  await commands.restoreRequests();
});

describe.each(["dialog", "page"] as const)(
  "the sign-up form in a %s, while its code loads",
  (host) => {
    it.each([320, 390, 1440])("holds the form's height at %ipx", async (width) => {
      await page.viewport(width, 1200);
      open(host);
      const heading = await waitFor(() => screen.getByRole("heading", { name: TITLE }));
      await settle();
      const box = (host === "dialog" ? screen.getByRole("dialog") : heading.closest("main"))!;
      const held = box.getBoundingClientRect().height;
      expect(box.querySelector("[aria-busy]")).not.toBeNull();
      await page.screenshot({ path: `${SHOTS}/${host}-${width}-loading.png` });

      chunk.settle.in();
      await waitFor(() => expect(screen.getByLabelText("Email")).toBeDefined());
      expect(box.querySelector("[aria-busy]")).toBeNull();
      expect(box.getBoundingClientRect().height).toBeCloseTo(held, 0);
      await page.screenshot({ path: `${SHOTS}/${host}-${width}-form.png` });
    });

    it("holds the form's height with the human check on and a birthdate typed", async () => {
      sessionStorage.setItem("osn.signup.draft", JSON.stringify({ birthdate: "1990-01-01" }));
      await commands.failRequests("/turnstile/v0/api.js");
      await page.viewport(390, 1200);
      open(host, "1x00000000000000000000AA");
      const heading = await waitFor(() => screen.getByRole("heading", { name: TITLE }));
      await settle();
      const box = (host === "dialog" ? screen.getByRole("dialog") : heading.closest("main"))!;
      expect(box.textContent).not.toContain("13 or older");
      const held = box.getBoundingClientRect().height;
      chunk.settle.in();
      await waitFor(() => expect(screen.getByLabelText("Email")).toBeDefined());
      expect(box.getBoundingClientRect().height).toBeCloseTo(held, 0);
    });

    it("draws no field while a sign-up picked up again loads", async () => {
      localStorage.setItem(
        "osn.signup.enrolling",
        JSON.stringify({ profileId: "usr_1", handle: "ada", expiresAt: 4102444800000 }),
      );
      await page.viewport(390, 844);
      open(host);
      const heading = await waitFor(() => screen.getByRole("heading", { name: TITLE }));
      await settle();
      const box = (host === "dialog" ? screen.getByRole("dialog") : heading.closest("main"))!;
      expect(box.querySelector("[aria-busy]")).not.toBeNull();
      expect(box.textContent).not.toContain("13 or older");
      expect(box.textContent).not.toContain("By creating an account");
      await page.screenshot({ path: `${SHOTS}/${host}-resume-loading.png` });
      chunk.settle.in();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Add a passkey" })).toBeDefined(),
      );
    });

    it("says so when the code does not load, and still lets the person leave", async () => {
      await page.viewport(390, 844);
      open(host);
      await waitFor(() => screen.getByRole("heading", { name: TITLE }));
      chunk.settle.failed();
      const line = await waitFor(() => screen.getByRole("alert"));
      expect(line.textContent).toContain("Musubi could not finish loading. Reload and try again.");
      expect(document.querySelector("[aria-busy]")).toBeNull();
      await settle();
      await page.screenshot({ path: `${SHOTS}/${host}-failed.png` });
      await userEvent.click(
        screen.getByRole("button", { name: host === "dialog" ? "Cancel" : "Sign in instead" }),
      );
      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  },
);

it("keeps focus on the way back to sign-in as the form lands on a page", async () => {
  await page.viewport(390, 844);
  open("page");
  const held = await waitFor(() => screen.getByRole("button", { name: "Sign in instead" }));
  held.focus();
  chunk.settle.in();
  await waitFor(() => expect(held.isConnected).toBe(false));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sign in instead" }));
});
