import { screen, waitFor } from "@tools/solid-testing";
import { expect, it, vi } from "vitest";
import { cdp, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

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
import { inSetup, said } from "../../test-support/setup-api";
import { openPortal, question, resetPortal } from "../../test-support/setup-portal";

const linked = () =>
  [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    .map(({ href, sheet }) => ({ name: /(setup|scene)\.css/.exec(href)?.[1], up: sheet !== null }))
    .filter(({ name }) => name !== undefined);

it("tells the host when a stylesheet fails, keeps the one that came, and opens on the next try", async () => {
  await cdp().send("Network.enable");
  await cdp().send("Network.setBlockedURLs", { urls: ["*scene.css*"] });
  try {
    openPortal("/#/w/wed_a/setup/month", { weddings: [inSetup("month")] });
    await waitFor(() =>
      expect(said).toEqual([
        { tone: "error", text: "Setup did not open. Reload the page to try again." },
      ]),
    );
    expect(location.hash).toBe("#/w/wed_a");
    expect(document.querySelector(".sc-scene")).toBeNull();
    await expect(loadSetup()).rejects.toThrow(/stylesheet did not load/);
    expect(linked().map(({ name }) => name)).toEqual(["setup"]);
  } finally {
    await cdp().send("Network.setBlockedURLs", { urls: [] });
  }

  await Promise.all([loadSetup(), loadSetup()]);
  await loadSetup();
  expect(linked()).toEqual([
    { name: "setup", up: true },
    { name: "scene", up: true },
  ]);

  await userEvent.click(await screen.findByRole("link", { name: "Finish setting up" }));
  await question("When is it?");
  expect(getComputedStyle(document.querySelector("[data-setup-foot]")!).position).toBe("sticky");
  resetPortal();
});
