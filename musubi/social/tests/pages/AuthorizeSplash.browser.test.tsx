import { AuthorizeError } from "@osn/client";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

import "../../src/App.css";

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
  AuthorizeDeletionWindow: (props: { onSignedOut: () => void }) => (
    <button type="button" onClick={() => props.onSignedOut()}>
      sign out
    </button>
  ),
}));

import {
  appName,
  CHECKING,
  clearHash,
  deferred,
  NAME_AND_WORDS,
  never,
  open,
  orb,
  parts,
  press,
  signedIn,
  signedOut,
  SIGNING_IN,
  TAKING_BACK,
  WITH_ORB,
  WORDS_ALONE,
} from "../test-support/authorize-splash";

afterEach(() => {
  cleanup();
  clearHash();
  for (const mock of Object.values(api)) mock.mockReset();
});

it("draws one orb over our own app's name, from the sign-in until the app opens", async () => {
  const answer = deferred<{ redirectTo: string }>();
  api.submitDecision.mockReturnValue(answer.promise);
  api.getContext.mockResolvedValueOnce(signedOut()).mockResolvedValue(signedIn());
  open();
  await press("finish sign-in");

  expect(parts(await screen.findByText(SIGNING_IN))).toEqual(WITH_ORB);
  await waitFor(() => expect(orb()).not.toBeNull());
  const drawn = orb();
  answer.resolve({ redirectTo: "#opened" });

  expect(parts(await screen.findByText(TAKING_BACK))).toEqual(WITH_ORB);
  expect(orb()).toBe(drawn);
  expect(location.hash).toBe("#opened");
});

it("keeps the orb, its words and the name's place while a refused answer is read again", async () => {
  const answer = deferred<never>();
  api.submitDecision.mockReturnValue(answer.promise);
  api.getContext
    .mockResolvedValueOnce(signedOut())
    .mockResolvedValueOnce(signedIn())
    .mockReturnValue(never());
  open();
  await press("finish sign-in");
  await waitFor(() => expect(orb()).not.toBeNull());
  await waitFor(() => expect(api.submitDecision).toHaveBeenCalledOnce());
  const drawn = orb();
  const top = appName().getBoundingClientRect().top;
  answer.reject(new AuthorizeError("consent_required", 400, "PLANTED"));

  await waitFor(() => expect(api.getContext).toHaveBeenCalledTimes(3));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(parts(screen.getByText(SIGNING_IN))).toEqual(WITH_ORB);
  expect(orb()).toBe(drawn);
  expect(appName().getBoundingClientRect().top).toBe(top);
});

it("draws none for another company's app after a sign-in", async () => {
  api.getContext.mockResolvedValueOnce(signedOut(false)).mockReturnValue(never());
  open();
  await press("finish sign-in");

  expect(parts(await screen.findByText(CHECKING))).toEqual(WORDS_ALONE);
});

it("draws none before the page knows which app is asking", async () => {
  api.getContext.mockReturnValue(never());
  open();

  expect(parts(await screen.findByText(CHECKING))).toEqual(WORDS_ALONE);
});

it("draws none, and signs nobody in, after Sign out on the deletion screen", async () => {
  api.getContext
    .mockResolvedValueOnce(signedIn({ pendingDeletion: true, readyProfileIds: [] }))
    .mockReturnValue(never());
  open("consent");
  await press("sign out");

  expect(parts(await screen.findByText(CHECKING))).toEqual(NAME_AND_WORDS);
  expect(api.submitDecision).not.toHaveBeenCalled();
});

it("draws none when Cancel was pressed before the sign-in landed", async () => {
  api.decline.mockReturnValue(never());
  api.getContext.mockResolvedValueOnce(signedOut()).mockReturnValue(never());
  open();
  await press("Cancel");
  await press("finish sign-in");

  expect(parts(await screen.findByText(CHECKING))).toEqual(NAME_AND_WORDS);
});

it("draws none on the way back after Cancel", async () => {
  api.decline.mockResolvedValue({ redirectTo: "#left" });
  api.getContext.mockResolvedValue(signedOut());
  open();
  await press("Cancel");

  expect(parts(await screen.findByText(TAKING_BACK))).toEqual(NAME_AND_WORDS);
});
