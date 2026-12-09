import { AuthContext } from "@osn/client/solid";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

const loads = vi.hoisted(() => ({ count: 0 }));

vi.mock("../../src/components/AccountBannerStack", () => {
  loads.count += 1;
  return { default: () => <div data-testid="stack" /> };
});

import type { JSX } from "@solidjs/web";

import { AccountBanners } from "../../src/components/AccountBanners";

function authValue(profileId: string | null) {
  return { activeProfileId: () => profileId };
}

function renderGate(profileId: string | null): () => JSX.Element {
  return () => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- only `activeProfileId` is read
    <AuthContext value={authValue(profileId) as any}>
      <AccountBanners />
    </AuthContext>
  );
}

afterEach(() => {
  cleanup();
  loads.count = 0;
});

describe("<AccountBanners />", () => {
  it("renders nothing, and loads nothing, for a signed-out visitor", async () => {
    render(renderGate(null));

    await vi.dynamicImportSettled();
    expect(screen.queryByTestId("stack")).toBeNull();
    expect(loads.count).toBe(0);
  });

  it("mounts the stack once a session exists", async () => {
    render(renderGate("prof_1"));

    expect(await screen.findByTestId("stack")).toBeTruthy();
  });
});
