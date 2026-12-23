import type { OidcConnection, PublicProfile } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { Card } from "@shared/ui/ui/card";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/App.css";
import appLogo from "../test-support/app-logo.svg?no-inline";

const list = vi.hoisted(() => ({ apps: [] as unknown[] }));

vi.mock("../../src/lib/authClients", () => ({
  connectionsClient: {
    list: () => Promise.resolve({ connections: list.apps }),
    revoke: () => new Promise(() => {}),
  },
}));

import type { JSX } from "@solidjs/web";

import { AppRowsLoading } from "../../src/components/AppRowsLoading";
import { ConnectedAppsSection } from "../../src/components/ConnectedAppsSection";

const LOGO = new URL(appLogo, location.origin).href;
const CIRE_LINK = "https://host.cireweddings.com/#/remove-data";

function app(
  clientId: string,
  clientName: string | null,
  manageDataUrl: string | null,
  profileId = "prof_1",
): OidcConnection {
  return {
    clientId,
    clientName,
    logoUrl: null,
    profileId,
    scope: "openid profile",
    grantedAt: 1_700_000_000,
    manageDataUrl,
  };
}

const PROFILES: PublicProfile[] = [
  ["prof_1", "mira"],
  ["prof_2", "mira_studio"],
  ["prof_3", "a".repeat(30)],
].map(([id, handle]) => ({
  id: id!,
  handle: handle!,
  email: "mira@example.com",
  displayName: null,
  avatarUrl: null,
}));

const cire = app("cid_cire", "Cire", CIRE_LINK);
const pulse = app("cli_pulse", "Pulse", null);

function SignedIn(props: { children: JSX.Element; profiles: () => PublicProfile[] | null }) {
  const session = { accessToken: "tkn", idToken: null, expiresAt: 0, scopes: [] };
  const value = {
    sessionError: () => undefined,
    session: Object.assign(() => session, { state: "ready", latest: session }),
    profiles: props.profiles,
    profilesError: () => undefined,
  };
  return (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the section reads
    <AuthContext value={value as any}>{props.children}</AuthContext>
  );
}

function renderSection(profiles: () => PublicProfile[] | null = () => PROFILES) {
  render(() => (
    <SignedIn profiles={profiles}>
      <main class="px-4 md:px-8">
        <Card padding="section">
          <ConnectedAppsSection />
        </Card>
      </main>
    </SignedIn>
  ));
}

function rowOf(el: HTMLElement): HTMLElement {
  return el.closest<HTMLElement>("[data-app]")!;
}

beforeEach(async () => {
  await page.viewport(1440, 900);
});

afterEach(() => {
  cleanup();
  list.apps = [];
  document.documentElement.removeAttribute("style");
});

describe("Settings → Connected apps rows", () => {
  it.each([
    [390, 74, 126, 40],
    [1440, 70, 110, 28],
  ])(
    "at %ipx an app row is %ipx tall, %ipx with its link, the link %ipx tall at the row's start",
    async (width, plain, withLink, linkHeight) => {
      await page.viewport(width, 900);
      list.apps = [cire, pulse];
      renderSection();
      const pulseRow = rowOf(await screen.findByText("Pulse"));
      const cireRow = rowOf(screen.getByText("Cire"));
      for (const row of [pulseRow, cireRow]) {
        const style = getComputedStyle(row);
        expect(style.borderTopWidth).toBe("1px");
        expect(style.borderTopLeftRadius).toBe("8px");
        expect(style.borderBottomRightRadius).toBe("8px");
        expect([
          style.paddingTop,
          style.paddingRight,
          style.paddingBottom,
          style.paddingLeft,
        ]).toEqual(["16px", "16px", "16px", "16px"]);
      }
      expect(pulseRow.getBoundingClientRect().height).toBe(plain);
      expect(cireRow.getBoundingClientRect().height).toBe(withLink);

      const link = screen.getByRole("link", { name: "Remove my data from Cire" });
      const revoke = cireRow.querySelector("button")!;
      const box = link.getBoundingClientRect();
      const rowBox = cireRow.getBoundingClientRect();
      expect(box.height).toBe(linkHeight);
      expect(box.left).toBe(rowBox.left + 1 + 16);
      expect(box.top).toBe(revoke.parentElement!.getBoundingClientRect().bottom + 12);
      expect(box.width).toBeLessThan(rowBox.width - 2 - 32);
      await page.screenshot({
        path: `../../../../e2e-artifacts/musubi-connected-apps/rows-${width}.png`,
      });
    },
  );

  it("draws Remove my data from Cire to Cire's own screen, in a tab of its own", async () => {
    list.apps = [cire];
    renderSection();
    const link = await screen.findByRole("link", { name: "Remove my data from Cire" });
    expect(link.getAttribute("href")).toBe(CIRE_LINK);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.hasAttribute("aria-describedby")).toBe(false);
  });

  it("draws no link on a row whose app sent none", async () => {
    list.apps = [pulse];
    renderSection();
    await screen.findByText("Pulse");
    expect(screen.queryAllByRole("link")).toEqual([]);
  });

  it.each([
    ["plain http to a public host", app("cid_cire", "Cire", "http://host.cireweddings.com/#/x")],
    ["a script address", app("cid_cire", "Cire", "javascript:alert(1)")],
    ["an app with no name", app("cid_cire", null, CIRE_LINK)],
  ])("draws no link for %s", async (_what, refused) => {
    list.apps = [refused];
    renderSection();
    await screen.findByRole("button", { name: /^Revoke / });
    expect(screen.queryAllByRole("link")).toEqual([]);
  });

  it("keeps a 64-character name's link on one line, inside the row, at 320px", async () => {
    await page.viewport(320, 900);
    const name = `Cire ${"Weddings ".repeat(7)}Planner`.slice(0, 64);
    list.apps = [app("cid_cire", name, CIRE_LINK)];
    renderSection();
    const link = await screen.findByRole("link", { name: `Remove my data from ${name}` });
    const row = rowOf(link);
    expect(link.getBoundingClientRect().height).toBe(40);
    expect(link.getBoundingClientRect().right).toBeLessThanOrEqual(
      row.getBoundingClientRect().right - 1 - 16,
    );
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    expect(row.getBoundingClientRect().height).toBe(126);
    await page.screenshot({
      path: "../../../../e2e-artifacts/musubi-connected-apps/long-name-320.png",
    });
  });

  describe("an app three profiles have on", () => {
    const HANDLES = PROFILES.map((profile) => `@${profile.handle}`);
    const kites = (logoUrl: string | null) =>
      PROFILES.map(({ id }) => ({ ...app("cli_kite", "Kite", null, id), logoUrl }));
    const rows = () => [...document.querySelectorAll<HTMLElement>("[data-app]")];
    const heights = (elements: Element[]) =>
      elements.map((element) => element.getBoundingClientRect().height);

    function expectWhole(shown: string[]) {
      for (const [index, row] of rows().entries()) {
        const handle = within(row).getByText(shown[index]!);
        const words = document.createRange();
        words.selectNodeContents(handle);
        const inner = handle.parentElement!.getBoundingClientRect();
        for (const line of words.getClientRects()) {
          expect(line.right).toBeLessThanOrEqual(inner.right + 0.5);
        }
        expect(getComputedStyle(handle).overflow).toBe("visible");
        expect(handle.getBoundingClientRect().top).toBe(
          handle.previousElementSibling!.getBoundingClientRect().bottom,
        );
        expect(handle.getBoundingClientRect().bottom).toBe(
          handle.nextElementSibling!.getBoundingClientRect().top,
        );
        expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    }

    it.each([
      [320, "no logo", null, [86, 86, 102]],
      [320, "a logo", LOGO, [86, 86, 102]],
      [390, "no logo", null, [86, 86, 86]],
      [390, "a logo", LOGO, [86, 86, 102]],
      [1440, "no logo", null, [86, 86, 86]],
      [1440, "a logo", LOGO, [86, 86, 86]],
    ])(
      "at %ipx with %s each row shows its whole handle under the app's name",
      async (width, logo, logoUrl, tall) => {
        await page.viewport(width, 900);
        list.apps = kites(logoUrl);
        renderSection();
        await screen.findAllByText("Kite");
        expect(document.querySelectorAll("[data-app] img")).toHaveLength(logoUrl ? 3 : 0);
        expectWhole(HANDLES);
        expect(heights(rows())).toEqual(tall);
        await page.screenshot({
          path: `../../../../e2e-artifacts/musubi-connected-apps/three-profiles-${logo.replace(" ", "-")}-${width}.png`,
        });
      },
    );

    it.each([
      [320, "no logo", null],
      [320, "a logo", LOGO],
      [390, "no logo", null],
      [390, "a logo", LOGO],
    ])(
      "at %ipx, with %s and text twice the size, every handle stays whole",
      async (width, _logo, logoUrl) => {
        await page.viewport(width, 1400);
        const root = document.documentElement;
        for (const step of ["meta", "body", "title"]) {
          for (const name of [`--text-${step}`, `--text-${step}--line-height`]) {
            const at100 = parseFloat(getComputedStyle(root).getPropertyValue(name));
            root.style.setProperty(name, `${at100 * 2}px`);
          }
        }
        list.apps = kites(logoUrl);
        renderSection();
        await screen.findAllByText("Kite");
        expect(getComputedStyle(screen.getByText("@mira")).fontSize).toBe("24px");
        expectWhole(HANDLES);
      },
    );

    it("holds each handle's line while the profiles load, so no row moves", async () => {
      await page.viewport(390, 900);
      list.apps = kites(null);
      const [listed, setListed] = createSignal<PublicProfile[] | null>(null);
      renderSection(listed);
      await screen.findAllByText("Kite");
      expect(screen.queryAllByText(/^@/)).toEqual([]);
      const before = heights(rows());
      setListed(PROFILES);
      await screen.findByText("@mira");
      expect(before).toEqual([86, 86, 86]);
      expect(heights(rows())).toEqual(before);
    });

    it.each([320, 390, 1440])(
      "at %ipx the placeholders stand at the rows' heights",
      async (width) => {
        await page.viewport(width, 900);
        const [first, second] = kites(null);
        list.apps = [first, { ...second!, manageDataUrl: CIRE_LINK }, pulse, cire];
        renderSection();
        await screen.findAllByText("Kite");
        const landed = heights(rows());
        cleanup();
        render(() => (
          <Card padding="section">
            <AppRowsLoading />
          </Card>
        ));
        const blocks = [...document.querySelectorAll('[aria-hidden="true"]')].filter(
          (block) => block.getClientRects().length > 0,
        );
        expect(landed[0]).toBe(86);
        expect(heights(blocks)).toEqual(landed);
      },
    );

    it.each([320, 390])("at %ipx a busy Revoke leaves its row's handle whole", async (width) => {
      await page.viewport(width, 900);
      list.apps = kites(LOGO);
      renderSection();
      await screen.findAllByText("Kite");
      screen.getByRole("button", { name: `Revoke Kite for ${HANDLES[2]}` }).click();
      const busy = await screen.findByRole("button", { name: `Revoking Kite for ${HANDLES[2]}…` });
      await waitFor(() => expect(busy.querySelector("canvas")).not.toBeNull());
      expectWhole(HANDLES);
      expect(busy.getBoundingClientRect().right).toBeLessThanOrEqual(
        rowOf(busy).getBoundingClientRect().right - 1 - 16,
      );
      await page.screenshot({
        path: `../../../../e2e-artifacts/musubi-connected-apps/revoking-${width}.png`,
      });
    });
  });
});
