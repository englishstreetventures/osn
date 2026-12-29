import { cleanup, screen } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";

import "../../src/App.css";

const api = vi.hoisted(() => ({ getContext: vi.fn(), submitDecision: vi.fn() }));

vi.mock("../../src/lib/authorize", () => ({ authorizeClient: api }));
vi.mock("../../src/components/AuthorizeSignIn", () => ({
  AuthorizeSignIn: (props: { onSuccess: () => void }) => (
    <button type="button" onClick={() => props.onSuccess()}>
      finish sign-in
    </button>
  ),
}));

import {
  clearHash,
  deferred,
  open,
  orb,
  parts,
  press,
  signedIn,
  signedOut,
  SIGNING_IN,
  TAKING_BACK,
  WITH_ORB,
} from "../test-support/authorize-splash";

beforeAll(async () => {
  await commands.failRequests("/src/ui/orb.tsx");
});

afterEach(() => {
  cleanup();
  clearHash();
  for (const mock of Object.values(api)) mock.mockReset();
});

afterAll(async () => {
  await commands.restoreRequests();
});

it("keeps the orb's room, the name and the words when the orb never arrives, and opens the app", async () => {
  const answer = deferred<{ redirectTo: string }>();
  api.submitDecision.mockReturnValue(answer.promise);
  api.getContext.mockResolvedValueOnce(signedOut()).mockResolvedValue(signedIn());
  open();
  await press("finish sign-in");
  const words = await screen.findByText(SIGNING_IN);
  await expect(import("@shared/ui/ui/orb")).rejects.toThrow(
    "Failed to fetch dynamically imported module",
  );

  expect(parts(words)).toEqual(WITH_ORB);
  expect(orb()).toBeNull();
  const room = words.parentElement!.firstElementChild!.getBoundingClientRect();
  expect([room.width, room.height]).toEqual([64, 64]);
  answer.resolve({ redirectTo: "#opened" });

  expect(await screen.findByText(TAKING_BACK)).toBeDefined();
  expect(location.hash).toBe("#opened");
});
