import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

import "../../src/App.css";

const api = vi.hoisted(() => ({ getContext: vi.fn() }));
const module = vi.hoisted(() => {
  let land = () => {};
  const landed = new Promise<void>((resolve) => (land = resolve));
  return { asked: false, landed, land: () => land() };
});

vi.mock("@shared/ui/ui/orb", async (importOriginal) => {
  module.asked = true;
  await module.landed;
  return importOriginal();
});
vi.mock("../../src/lib/authorize", () => ({ authorizeClient: api }));
vi.mock("../../src/components/AuthorizeSignIn", () => ({
  AuthorizeSignIn: (props: { onSuccess: () => void }) => (
    <button type="button" onClick={() => props.onSuccess()}>
      finish sign-in
    </button>
  ),
}));

import {
  appName,
  never,
  open,
  orb,
  parts,
  press,
  signedOut,
  SIGNING_IN,
  WITH_ORB,
} from "../test-support/authorize-splash";

afterEach(() => {
  cleanup();
  api.getContext.mockReset();
});

const place = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};

it("asks for the orb with the form on screen, and moves nothing when it lands late", async ({
  task,
}) => {
  const isFirstRun = !task.result?.repeatCount;
  api.getContext.mockResolvedValueOnce(signedOut()).mockReturnValue(never());
  open();
  await screen.findByRole("button", { name: "finish sign-in" });
  await waitFor(() => expect(module.asked).toBe(true), { timeout: 5_000 });
  await press("finish sign-in");

  const words = await screen.findByText(SIGNING_IN);
  await document.fonts.ready;
  expect(parts(words)).toEqual(WITH_ORB);
  expect(isFirstRun && orb() !== null, "the module is still held back").toBe(false);
  const before = [place(appName()), place(words)];
  module.land();

  await waitFor(() => expect(orb()).not.toBeNull());
  expect(place(orb()!)).toMatchObject({ width: 64, height: 64 });
  expect([place(appName()), place(words)]).toEqual(before);
});
