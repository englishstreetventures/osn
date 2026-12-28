import { resetToasts, toast, Toaster } from "@shared/toast";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import GuestsEditor from "../../src/components/GuestsEditor";
import { CEREMONY, json } from "../test-support/event-server";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";
import { settle } from "../test-support/picture-each";

afterEach(() => {
  resetToasts();
  cleanup();
  resetOrganiserMocks();
});

const toastBox = () =>
  screen.getByText("Copied").closest<HTMLElement>(".ui-toast")!.getBoundingClientRect();

describe("a toast over an editor's save bar", () => {
  it.each([
    [1280, 800],
    [390, 844],
  ])(
    "a toast stands above the bar, whose Save changes takes the press, at %ipx",
    async (width, height) => {
      await page.viewport(width, height);
      authFetchMock.mockImplementation(async (url: string) => {
        if (String(url).endsWith("/changes/head")) return json({ revision: "rev_1" });
        return json(String(url).endsWith("/events") ? [CEREMONY] : []);
      });
      render(() => (
        <>
          <GuestsEditor weddingId="wed_a" />
          <Toaster position="bottom-right" topLayer />
        </>
      ));
      const [add] = await screen.findAllByRole("button", { name: "Add household" });
      await userEvent.click(add!);
      const save = await screen.findByRole("button", { name: "Save changes" });
      toast.success("Copied");
      await screen.findByText("Copied");
      await settle();

      const at = save.getBoundingClientRect();
      const [x, y] = [at.left + at.width / 2, at.top + at.height / 2];
      expect(save.contains(document.elementFromPoint(x, y))).toBe(true);
      let bar: HTMLElement = save;
      while (getComputedStyle(bar).position !== "fixed") bar = bar.parentElement!;
      expect(toastBox().bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top + 0.5);

      const lifted = toastBox().bottom;
      await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      await waitFor(() => expect(toastBox().bottom).toBeGreaterThan(lifted));
    },
  );
});
