import { cardClass } from "@cire/ui/card";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import InviteEmailReach from "../../../src/components/invite/InviteEmailReach";
import {
  __resetHouseholdsCache,
  type OrganiserHouseholdRow,
} from "../../../src/lib/households-store";

const NAMES = [
  "Wolfeschlegelsteinhausenbergerdorffwelchevoralternwarengewissenhaft",
  "Achterberg",
  "The Montgomery-Featherstonehaugh and van der Westhuizen family of Lower Slaughter",
  "Nguyen",
  "Okafor",
] as const;
const STATES = ["no_address", "reached", "no_address", "reached", "skipped"] as const;

const homes = (n: number): OrganiserHouseholdRow[] =>
  Array.from({ length: n }, (_, i) => ({
    familyId: `fam_${i}`,
    publicId: `${NAMES[i % 5]!.split(" ")[0]!.toUpperCase().slice(0, 24)}-WIDGET-AB3K9-${i}`,
    familyName: NAMES[i % 5]!,
    guestCount: 2,
    codeSharedAt: i % 10 === 0 ? 1_700_000_000_000 : null,
    firstOpenedAt: null,
    deactivatedAt: null,
  }));

function serve(n: number) {
  const rows = homes(n);
  authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const reply = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    if (url.endsWith("/households")) return reply(rows);
    const { households } = JSON.parse(String(init!.body)) as { households: "all" | string[] };
    const picked = rows.filter((r) => households === "all" || households.includes(r.familyId));
    const seen = picked.map((r) => ({
      familyId: r.familyId,
      state: STATES[Number(r.familyId.slice(4)) % 5]!,
      codeReplaced: Number(r.familyId.slice(4)) % 4 === 1,
    }));
    const count = (state: string) => seen.filter((h) => h.state === state).length;
    return reply({
      delivery: "on",
      addresses: count("reached") * 2,
      linkedAccounts: Math.floor(count("reached") / 4),
      skipped: {
        suppressed: count("skipped"),
        unconfirmed: 1,
        same_address: 1,
        repeat: 1,
        withdrawn: 0,
      },
      households: seen,
    });
  });
}

async function draw(n: number, viewport: number, width: number) {
  await page.viewport(viewport, 900);
  serve(n);
  render(() => (
    <div data-testid="page" style={{ width: `${width}px` }}>
      <div class={`${cardClass({ padding: "lg" })} @container/builder`}>
        <InviteEmailReach
          weddingId="wed_reach"
          weddingName="Amara & Sam"
          weddingSlug="amara-and-sam"
          savedLine={null}
          draftLine=""
        />
      </div>
    </div>
  ));
  await waitFor(() => screen.getByRole("heading", { name: /no email address$/ }));
}

const pickSome = () => fireEvent.click(screen.getByRole("radio", { name: "Some households" }));

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  __resetHouseholdsCache();
  delete document.documentElement.dataset.theme;
});

function expectNothingSpills() {
  const card = screen.getByTestId("page").getBoundingClientRect();
  const past = [...screen.getByTestId("page").querySelectorAll("*")]
    .filter((el) => !el.closest(".sr-only") && el.getBoundingClientRect().width > 0)
    .filter((el) => el.getBoundingClientRect().right > card.right + 0.5)
    .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`);
  expect(past).toEqual([]);
  for (const list of screen.queryAllByRole("list")) {
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  }
}

describe("who an invite email would reach, drawn", () => {
  it.each([
    [320, 5],
    [320, 400],
    [390, 120],
    [1280, 400],
  ])("at %ipx with %i households, names whole and nothing past the card", async (viewport, n) => {
    await draw(n, viewport, Math.min(viewport - 24, 1000));
    expectNothingSpills();
    pickSome();
    await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(n));
    expectNothingSpills();

    for (const el of screen.getByTestId("page").querySelectorAll<HTMLElement>("[data-household]")) {
      expect(getComputedStyle(el).textOverflow).not.toBe("ellipsis");
      expect(el.scrollWidth).toBeLessThanOrEqual(Math.max(el.clientWidth, el.offsetWidth) + 1);
    }
  });

  it("holds 400 households in lists that scroll, on a page a few screens long", async () => {
    await draw(400, 390, 366);
    pickSome();
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Pick all" })));
    await waitFor(
      () => screen.getByRole("heading", { name: "160 households have no email address" }),
      {
        timeout: 4000,
      },
    );

    const noAddress = screen.getByRole("list", { name: /no email address$/ });
    expect(within(noAddress).getAllByRole("listitem")).toHaveLength(160);
    expect(noAddress.scrollHeight).toBeGreaterThan(noAddress.clientHeight);
    expect(noAddress.clientHeight).toBeLessThanOrEqual(400);
    expect(screen.getByTestId("page").getBoundingClientRect().height).toBeLessThan(900 * 3);
  });

  const corners = async (viewport: number) => {
    await draw(12, viewport, Math.min(viewport - 24, 1000));
    pickSome();
    const box = (name: string) => screen.getByRole("region", { name }).getBoundingClientRect();
    return { pick: box("Pick households"), answer: box("The email would reach") };
  };

  it("draws the answer under the pick on a phone", async () => {
    const { pick, answer } = await corners(390);
    expect(answer.top).toBeGreaterThanOrEqual(pick.bottom);
    expect(answer.left).toBe(pick.left);
  });

  it("draws the answer beside the pick on a desktop", async () => {
    const { pick, answer } = await corners(1280);
    expect(answer.left).toBeGreaterThanOrEqual(pick.right);
    expect(Math.abs(answer.top - pick.top)).toBeLessThan(2);
  });

  it("draws the ticked list beside the answer for every household, and leaves it out on a phone", async () => {
    await draw(12, 1280, 1000);
    expect(screen.getAllByRole("checkbox")).toHaveLength(12);
    cleanup();
    __resetHouseholdsCache();
    await draw(12, 390, 366);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("gives every tick a 44px target on a phone, none over another", async () => {
    await draw(12, 390, 366);
    pickSome();
    const rows = await waitFor(() => {
      const labels = screen.getAllByRole("checkbox").map((box) => box.closest("label")!);
      expect(labels).toHaveLength(12);
      return labels.map((label) => label.getBoundingClientRect());
    });
    for (const row of rows) expect(row.height).toBeGreaterThanOrEqual(44);
    const gaps = rows.slice(1).map((row, i) => row.top - rows[i]!.bottom);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(-0.5);
  });
});
