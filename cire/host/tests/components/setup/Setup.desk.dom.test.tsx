import { cleanup, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));

import { loadSetup } from "../../../src/components/setup/load-setup";
import { inSetup, profile } from "../../test-support/setup-api";
import { openPortal, question, resetPortal } from "../../test-support/setup-portal";

afterEach(() => {
  cleanup();
  resetPortal();
});

it("is out of the way of a keyboard and a screen reader, and keeps no heading's focus", async () => {
  await loadSetup();
  openPortal("/#/w/wed_a/setup/country", {
    weddings: [inSetup("plan")],
    profile: profile({ country: "GB" }),
  });
  const heading = await question("Where are you based?");
  await waitFor(() => expect(document.activeElement).toBe(heading));
  const scene = document.querySelector(".sc-scene")!;
  expect(scene.getAttribute("aria-hidden")).toBe("true");
  expect(scene.querySelectorAll("a, button, input, select, [tabindex]")).toHaveLength(0);
});
