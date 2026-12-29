import { AuthorizeError, type AuthorizeErrorCode } from "@osn/client";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getContext: vi.fn(),
  submitDecision: vi.fn(),
  decline: vi.fn(),
}));

vi.mock("../../src/lib/authorize", () => ({ authorizeClient: api }));
vi.mock("../../src/components/AuthorizeSignIn", () => ({
  AuthorizeSignIn: (props: { onSuccess: () => void }) => (
    <button type="button" onClick={() => props.onSuccess()}>
      finish sign-in
    </button>
  ),
}));
vi.mock("../../src/components/AuthorizeDeletionWindow", () => ({
  AuthorizeDeletionWindow: (props: {
    onKept: (pressed: boolean) => void;
    app: { back: () => Promise<void> };
  }) => (
    <>
      <button type="button" onClick={() => props.onKept(true)}>
        keep
      </button>
      <button type="button" onClick={() => void props.app.back().catch(() => undefined)}>
        back to the app
      </button>
    </>
  ),
}));

import {
  CHECKING,
  clearHash,
  NAME_AND_WORDS,
  never,
  open,
  parts,
  press,
  signedIn,
  signedOut,
  SIGNING_IN,
  TAKING_BACK,
  WITH_ORB,
} from "../test-support/authorize-splash";

const deleting = () => signedIn({ pendingDeletion: true, readyProfileIds: [] });
const failed = (code: AuthorizeErrorCode) => new AuthorizeError(code, 400, "PLANTED");

afterEach(() => {
  cleanup();
  clearHash();
  for (const mock of Object.values(api)) mock.mockReset();
});

describe("the splash after Keep my account", () => {
  it("signs the person in, with the orb", async () => {
    api.getContext.mockResolvedValueOnce(deleting()).mockReturnValue(never());
    open("consent");
    await press("keep");

    expect(parts(await screen.findByText(SIGNING_IN))).toEqual(WITH_ORB);
  });

  it("only checks the request when the app asked which account to use", async () => {
    api.getContext.mockResolvedValueOnce(deleting()).mockReturnValue(never());
    open("select_account");
    await press("keep");

    expect(parts(await screen.findByText(CHECKING))).toEqual(NAME_AND_WORDS);
  });

  it("only checks the request when a profile already chosen waits to be allowed", async () => {
    api.submitDecision.mockRejectedValue(failed("access_denied"));
    api.getContext
      .mockResolvedValueOnce(signedIn({ readyProfileIds: [] }))
      .mockResolvedValueOnce(deleting())
      .mockReturnValue(never());
    open("select_account");
    await press("Continue");
    await press("Allow");
    await press("keep");

    expect(parts(await screen.findByText(CHECKING))).toEqual(NAME_AND_WORDS);
  });

  it("only checks the request when Back to the app was pressed first, and failed", async () => {
    api.decline.mockRejectedValue(failed("unknown"));
    api.getContext.mockResolvedValueOnce(deleting()).mockReturnValue(never());
    open("consent");
    await press("back to the app");
    await waitFor(() => expect(api.decline).toHaveBeenCalledOnce());
    await press("keep");

    expect(parts(await screen.findByText(CHECKING))).toEqual(NAME_AND_WORDS);
  });
});

describe("the way back after a press that follows a sign-in", () => {
  it.each([
    ["Allow", "consent_required"],
    ["Continue", "unknown"],
  ] as const)("draws no orb after %s", async (button, code) => {
    api.submitDecision
      .mockRejectedValueOnce(failed(code))
      .mockResolvedValue({ redirectTo: "#opened" });
    api.getContext.mockResolvedValueOnce(signedOut()).mockResolvedValue(signedIn());
    open();
    await press("finish sign-in");
    await press(button);

    expect(parts(await screen.findByText(TAKING_BACK))).toEqual(NAME_AND_WORDS);
    expect(location.hash).toBe("#opened");
  });
});
