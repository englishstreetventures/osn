import { Suspense, type JSX } from "solid-js";
import { renderToStringAsync } from "solid-js/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import ClassicInvitePage from "../../src/designs/classic/InvitePage";
import GalaInvitePage from "../../src/designs/gala/InvitePage";

afterEach(() => {
  vi.unstubAllGlobals();
});

function serverRender(island: () => JSX.Element): Promise<string> {
  return renderToStringAsync(() => <Suspense>{island()}</Suspense>);
}

const packs = [
  ["classic", ClassicInvitePage],
  ["gala", GalaInvitePage],
] as const;

describe.each(packs)("%s InvitePage, rendered on the server", (_pack, InvitePage) => {
  it("renders the code entry from its props and fetches nothing", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({})));
    vi.stubGlobal("fetch", fetchMock);

    const html = await serverRender(() => (
      <InvitePage
        apiUrl="https://api.test"
        slug="anita-and-ben"
        theme={{ headingFont: null, bodyFont: null, tones: { welcome: "card" } }}
        details={null}
        welcomeMessage={null}
      />
    ));

    expect(html).toContain("Enter your code");
    expect(html).toContain("--invite-section-bg:var(--color-surface)");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches nothing when the route had no payload either — the retry is the browser's", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({})));
    vi.stubGlobal("fetch", fetchMock);

    const html = await serverRender(() => (
      <InvitePage apiUrl="https://api.test" slug="anita-and-ben" inviteMissing />
    ));

    expect(html).toContain("Enter your code");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
