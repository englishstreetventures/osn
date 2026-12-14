import { cleanup } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetHostsCache, type HostSeat } from "../../src/lib/hosts-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { assignOpeningMs } from "../test-support/assign-pace";

const seat = (key: string, role: HostSeat["role"], displayName?: string): HostSeat => ({
  hostId: `whost_${key}`,
  osnProfileId: `usr_${key}`,
  handle: key,
  role,
  ...(displayName ? { displayName } : {}),
});

const FOUR: HostSeat[] = [
  seat("ana", "owner", "Ana Okafor"),
  seat("ben", "owner", "Ben Okafor"),
  seat("maximiliana", "helper", "Maximiliana Featherstonehaugh-Okonkwo"),
  seat("jo", "editor"),
];

beforeEach(() => {
  __resetTasksCache();
  __resetHostsCache();
  authFetch.mockReset();
});

afterEach(() => cleanup());

describe("the popover's pace follows the input", () => {
  it("keeps 320ms on touch", async () => {
    await page.viewport(1280, 800);
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try {
      expect(matchMedia("(pointer: coarse)").matches).toBe(true);
      expect(await assignOpeningMs(authFetch, FOUR, FOUR[0]!.hostId)).toBe(320);
    } finally {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});
