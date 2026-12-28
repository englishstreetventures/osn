import type { OidcConnection, PublicProfile } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { Card } from "@shared/ui/ui/card";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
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
  ["prof_1", "mira", "Mira Okafor"],
  ["prof_2", "mira_studio", null],
  ["prof_3", "a".repeat(30), "Mira's workshop"],
].map(([id, handle, displayName]) => ({
  id: id!,
  handle: handle!,
  email: "mira@example.com",
  displayName: displayName!,
  avatarUrl: null,
}));
const ONE = PROFILES.slice(0, 1);

const cire = app("cid_cire", "Cire", CIRE_LINK);
const pulse = app("cli_pulse", "Pulse", null);

function SignedIn(props: { children: JSX.Element; profiles: PublicProfile[] }) {
  const session = { accessToken: "tkn", idToken: null, expiresAt: 0, scopes: [] };
  const value = {
    sessionError: () => undefined,
    session: Object.assign(() => session, { state: "ready", latest: session }),
    profiles: () => props.profiles,
    profilesError: () => undefined,
    mainProfileId: () => "prof_1",
  };
  return (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the slice of AuthContext the section reads
    <AuthContext value={value as any}>{props.children}</AuthContext>
  );
}

function renderIn(profiles: PublicProfile[], shown: () => JSX.Element) {
  render(() => (
    <SignedIn profiles={profiles}>
      <main class="px-4 md:px-8">
        <Card padding="section">{shown()}</Card>
      </main>
    </SignedIn>
  ));
}

const renderSection = (profiles = ONE) => renderIn(profiles, () => <ConnectedAppsSection />);

const settled = () =>
  Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {})));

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
  document.documentElement.classList.remove("dark");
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

  describe("three profiles' apps", () => {
    const kites = (logoUrl: string | null) =>
      PROFILES.map(({ id }) => ({ ...app("cli_kite", "Kite", null, id), logoUrl }));
    const heads = () => screen.getAllByRole("heading", { level: 3 });
    const bodies = () => heads().map((head) => head.nextElementSibling!);
    const heights = (elements: Element[]) =>
      elements.map((element) => element.getBoundingClientRect().height);

    function expectHeadsWhole() {
      expect(heads()).toHaveLength(3);
      for (const [index, head] of heads().entries()) {
        const handle = within(head).getByText(`@${PROFILES[index]!.handle}`);
        const words = document.createRange();
        words.selectNodeContents(handle);
        const inner = head.getBoundingClientRect();
        for (const line of words.getClientRects()) {
          expect(line.right).toBeLessThanOrEqual(inner.right + 0.5);
          expect(line.bottom).toBeLessThanOrEqual(inner.bottom + 0.5);
        }
        expect(getComputedStyle(handle).overflow).toBe("visible");
        expect(head.scrollWidth).toBeLessThanOrEqual(head.clientWidth);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    }

    function expectRhythm() {
      const boxes = heads().map((head, index) => ({
        head: head.getBoundingClientRect(),
        body: bodies()[index]!.getBoundingClientRect(),
      }));
      expect(boxes.map(({ head, body }) => body.top - head.bottom)).toEqual([12, 12, 12]);
      expect(boxes.slice(1).map(({ head }, index) => head.top - boxes[index]!.body.bottom)).toEqual(
        [24, 24],
      );
    }

    it.each([
      [320, [22, 22, 36]],
      [390, [22, 22, 22]],
      [1440, [22, 22, 22]],
    ])("at %ipx each stands under a head with its whole handle", async (width, tall) => {
      await page.viewport(width, 900);
      const [first, , third] = kites(LOGO);
      list.apps = [first, pulse, { ...third!, manageDataUrl: CIRE_LINK }];
      renderSection(PROFILES);
      await screen.findByText("Pulse");
      expectHeadsWhole();
      expectRhythm();
      expect(heights(heads())).toEqual(tall);
      expect(within(bodies()[1] as HTMLElement).getByText("No apps yet.")).toBeTruthy();
      const mark = screen.getByText("Main profile");
      expect(heads()[0]!.contains(mark)).toBe(true);
      for (const theme of ["light", "dark"]) {
        document.documentElement.classList.toggle("dark", theme === "dark");
        await settled();
        await page.screenshot({
          path: `../../../../e2e-artifacts/musubi-connected-apps/groups-${width}-${theme}.png`,
        });
      }
    });

    it.each([320, 390])(
      "at %ipx, with text twice the size, every handle stays whole",
      async (width) => {
        await page.viewport(width, 1400);
        const root = document.documentElement;
        for (const step of ["meta", "body", "title"]) {
          for (const name of [`--text-${step}`, `--text-${step}--line-height`]) {
            const at100 = parseFloat(getComputedStyle(root).getPropertyValue(name));
            root.style.setProperty(name, `${at100 * 2}px`);
          }
        }
        list.apps = kites(LOGO);
        renderSection(PROFILES);
        await screen.findAllByText("Kite");
        expect(getComputedStyle(screen.getByText("@mira")).fontSize).toBe("24px");
        expectHeadsWhole();
        await page.screenshot({
          path: `../../../../e2e-artifacts/musubi-connected-apps/groups-large-text-${width}.png`,
        });
      },
    );

    it.each([320, 390])("at %ipx a busy Revoke leaves the heads whole", async (width) => {
      await page.viewport(width, 900);
      list.apps = kites(LOGO);
      renderSection(PROFILES);
      await screen.findAllByText("Kite");
      const whose = `@${PROFILES[2]!.handle}`;
      screen.getByRole("button", { name: `Revoke Kite for ${whose}` }).click();
      const busy = await screen.findByRole("button", { name: `Revoking Kite for ${whose}…` });
      await waitFor(() => expect(busy.querySelector("canvas")).not.toBeNull());
      expectHeadsWhole();
      expect(busy.getBoundingClientRect().right).toBeLessThanOrEqual(
        rowOf(busy).getBoundingClientRect().right - 1 - 16,
      );
      await page.screenshot({
        path: `../../../../e2e-artifacts/musubi-connected-apps/revoking-${width}.png`,
      });
    });
  });

  it.each([320, 390])(
    "at %ipx a heading cuts a 64-character name short, over a whole handle and the mark",
    async (width) => {
      await page.viewport(width, 900);
      const name = "W".repeat(64);
      const handle = "a".repeat(30);
      list.apps = [pulse];
      renderSection([{ ...PROFILES[0]!, displayName: name, handle }, PROFILES[1]!]);
      const words = await screen.findByText(name);
      const head = words.closest("h3")!;
      const inside = head.getBoundingClientRect();

      expect(getComputedStyle(words).textOverflow).toBe("ellipsis");
      expect(words.scrollWidth).toBeGreaterThan(words.clientWidth);
      expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(inside.right);
      for (const part of [within(head).getByText(`@${handle}`), screen.getByText("Main profile")]) {
        const range = document.createRange();
        range.selectNodeContents(part);
        for (const line of range.getClientRects()) {
          expect(line.right).toBeLessThanOrEqual(inside.right);
          expect(line.bottom).toBeLessThanOrEqual(inside.bottom);
        }
      }
      expect(getComputedStyle(within(head).getByText(`@${handle}`)).overflow).toBe("visible");
      expect(head.nextElementSibling!.getBoundingClientRect().top - inside.bottom).toBe(12);
      expect(document.documentElement.scrollWidth).toBe(width);
      await page.screenshot({
        path: `../../../../e2e-artifacts/musubi-connected-apps/long-head-${width}.png`,
      });
    },
  );

  describe("the placeholder", () => {
    const blocks = () =>
      [...document.querySelectorAll('main [aria-hidden="true"]')].filter(
        (block) => block.getClientRects().length > 0,
      );
    const tops = (elements: Element[]) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return [box.top, box.height];
      });
    const rows = () => [...document.querySelectorAll("[data-app]")];

    it.each([320, 390, 1440])("at %ipx stands where one profile's rows land", async (width) => {
      await page.viewport(width, 900);
      list.apps = [pulse, cire];
      renderSection();
      await screen.findByText("Pulse");
      const landed = tops(rows());
      expect(landed).toHaveLength(2);
      cleanup();
      renderIn(ONE, () => <AppRowsLoading />);
      expect(tops(blocks())).toEqual(landed);
      expect(screen.queryAllByRole("heading")).toEqual([]);
    });

    it.each([320, 390, 1440])(
      "at %ipx holds two profiles' heads and a row under each",
      async (width) => {
        await page.viewport(width, 900);
        const two = [PROFILES[0]!, PROFILES[2]!];
        list.apps = [pulse, app("cli_kite", "Kite", null, "prof_3")];
        renderSection(two);
        await screen.findByText("Kite");
        const heads = () => screen.getAllByRole("heading", { level: 3 });
        const landed = [tops(heads()), tops(rows())];
        cleanup();
        renderIn(two, () => <AppRowsLoading />);
        expect([tops(heads()), tops(blocks())]).toEqual(landed);
        expect(heads().map((head) => head.textContent.includes("Main profile"))).toEqual([
          true,
          false,
        ]);
        await page.screenshot({
          path: `../../../../e2e-artifacts/musubi-connected-apps/groups-loading-${width}.png`,
        });
      },
    );
  });
});
