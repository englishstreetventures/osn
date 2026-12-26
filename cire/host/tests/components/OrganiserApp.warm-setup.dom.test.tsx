import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));
vi.mock("../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: { weddingId: string }) => (
    <h2 tabindex="-1" data-testid="dashboard">
      {props.weddingId}
    </h2>
  ),
}));
const read = vi.hoisted(() => vi.fn());
vi.mock("../../src/components/setup/load-setup", () => ({
  loadSetup: () => {
    read();
    return new Promise(() => {});
  },
  warmSetup: read,
}));

import { FakeApi, held, inSetup, wedding } from "../test-support/setup-api";
import { openPortal, resetPortal } from "../test-support/setup-portal";

beforeEach(() => {
  read.mockReset();
});

afterEach(() => {
  cleanup();
  resetPortal();
});

describe("setup's code, while the list of weddings is out", () => {
  function openUnread(address: string) {
    const api = new FakeApi({});
    api.next("GET", /^\/weddings$/, held().response);
    openPortal(address, api);
    return waitFor(() => expect(api.count("GET", /^\/weddings$/)).toBe(1));
  }

  it.each([
    ["a new wedding", "/#/weddings/new"],
    ["a page of setup", "/#/w/wed_a/setup/month"],
    ["a paid return to setup", "/?w=wed_a&m=setup&upgrade=upg_1"],
    ["a cancelled return to setup", "/?w=wed_a&m=setup"],
    ["a link with the names in it", "/?name=Amara%20%26%20Sam"],
  ])("is read for %s", async (_what, address) => {
    await openUnread(address);
    expect(read).toHaveBeenCalled();
  });

  it.each([
    ["the list", "/"],
    ["a wedding", "/#/w/wed_a"],
    ["a wedding, with names in the address", "/?name=Amara%20%26%20Sam#/w/wed_a"],
    ["a return to a module", "/?w=wed_a&m=registry&upgrade=upg_1"],
    ["Security", "/#/security"],
  ])("is left for %s", async (_what, address) => {
    await openUnread(address);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("setup's code, from what lists the weddings", () => {
  const OTHER = { id: "wed_b", slug: "ana-bo", displayName: "Ana & Bo" };
  const ways: [string, () => void, string][] = [
    [
      "the switcher",
      () =>
        fireEvent.pointerDown(screen.getByRole("button", { name: /switch wedding$/ }), {
          button: 0,
        }),
      "menuitem",
    ],
    ["the palette", () => fireEvent.keyDown(document, { key: "k", metaKey: true }), "option"],
  ];

  async function openWith(other: ReturnType<typeof wedding>, open: () => void, role: string) {
    openPortal("/#/w/wed_a", { weddings: [wedding(), other] });
    await screen.findByTestId("dashboard");
    expect(read).not.toHaveBeenCalled();
    open();
    await screen.findByRole(role, { name: /Ana & Bo/ });
  }

  it.each(ways)("is read as %s opens, when it lists one in setup", async (_way, open, role) => {
    await openWith(inSetup("month", OTHER), open, role);
    expect(read).toHaveBeenCalled();
  });

  it.each(ways)("is left as %s opens, when none is in setup for them", async (_way, open, role) => {
    await openWith(inSetup("month", { ...OTHER, role: "editor" }), open, role);
    expect(read).not.toHaveBeenCalled();
  });
});
