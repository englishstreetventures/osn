import { cleanup } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { timeOpeningMs } from "../test-support/popover-pace";

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  authFetch.mockReset();
});

afterEach(() => cleanup());

describe("the time popover's pace follows the input", () => {
  it("keeps 320ms on touch", async () => {
    await page.viewport(1280, 800);
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try {
      expect(matchMedia("(pointer: coarse)").matches).toBe(true);
      expect(await timeOpeningMs(authFetch)).toBe(320);
    } finally {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});
