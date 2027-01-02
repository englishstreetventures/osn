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
    .filter(({ href }) => href.includes("/setup/sheet.css"))
    .map(({ sheet }) => sheet !== null);

it("tells the host when the stylesheet fails, and opens on the next try", async () => {
  await cdp().send("Network.enable");
  await cdp().send("Network.setBlockedURLs", { urls: ["*setup/sheet.css*"] });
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
    expect(linked()).toEqual([]);
  } finally {
    await cdp().send("Network.setBlockedURLs", { urls: [] });
  }

  await Promise.all([loadSetup(), loadSetup()]);
  await loadSetup();
  expect(linked()).toEqual([true]);

  await userEvent.click(await screen.findByRole("link", { name: "Finish setting up" }));
  await question("When is it?");
  const foot = await waitFor(() => {
    const found = document.querySelector("[data-setup-foot]");
    expect(found).not.toBeNull();
    return found!;
  });
  expect(getComputedStyle(foot).position).toBe("sticky");
  resetPortal();
});
