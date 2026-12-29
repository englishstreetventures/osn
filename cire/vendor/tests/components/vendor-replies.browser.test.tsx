import { localTimeZone, Temporal } from "@shared/temporal";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION } = await import("../test-support/dashboard");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch,
      logout: async () => {},
      signIn: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));

import ClaimApp from "../../src/components/ClaimApp";
import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import { dashboardFetch, ENQUIRY, LISTING, ORGS } from "../test-support/dashboard";
import { useFallbackFonts } from "../test-support/fonts";

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;
const LOOKS = VIEWPORTS.flatMap((viewport) => THEMES.map((theme) => ({ viewport, theme })));
type Look = (typeof LOOKS)[number];

const ENDED =
  "This conversation has ended because the person who started it deleted their Musubi account.";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const LISTING_NAME = "The Old Mill";
const invite = (name = LISTING_NAME) => json({ listing: { directoryVendorId: "dv_1", name } });
const parkToken = () => sessionStorage.setItem("cire.vendor.claim-token", "tok");
const LONG = "W".repeat(100);

const yesterday = (hour: number, minute: number) =>
  Temporal.Now.plainDateISO(localTimeZone())
    .subtract({ days: 1 })
    .toZonedDateTime({ timeZone: localTimeZone(), plainTime: { hour, minute } }).epochMilliseconds;
const message = (over: object) => ({
  id: "msg",
  side: "couple",
  mine: false,
  senderName: null,
  body: "",
  createdAt: yesterday(9, 12),
  ...over,
});
const FIRST = "Is the barn free on the first Saturday of March? We'd be about 120 guests.";

function answers(byPath: { readonly [path: string]: () => Response }) {
  authFetch.mockImplementation(async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input));
    return byPath[pathname]?.() ?? dashboardFetch(input);
  });
}

const enquiry = (over: object, thread: object) => ({
  "/api/vendor/enquiries": () => json({ enquiries: [{ ...ENQUIRY, ...over }], nextCursor: null }),
  [`/api/vendor/enquiries/${ENQUIRY.id}/messages`]: () =>
    json({ ended: false, quotedMinor: null, ...thread }),
});

function dress({ viewport, theme }: Look) {
  setThemePreference(theme);
  useFallbackFonts();
  return page.viewport(viewport.width, viewport.height);
}

async function picture(state: string, { viewport, theme }: Look) {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  await page.viewport(viewport.width, Math.max(viewport.height, root.scrollHeight));
  await page.screenshot({
    path: `../../../../e2e-artifacts/vendor-replies/${state}-vendor-${viewport.name}-${theme}.png`,
  });
}

async function openThread(look: Look) {
  await dress(look);
  history.replaceState(null, "", "/#/enquiries");
  render(() => (
    <div class="@container/frame">
      <VendorApp />
    </div>
  ));
  const row = await screen.findByRole(
    "button",
    { name: new RegExp(ENQUIRY.weddingName) },
    { timeout: 5_000 },
  );
  row.click();
}

async function openClaim(look: Look) {
  await dress(look);
  render(() => (
    <div class="@container/frame">
      <main class="page-frame py-16 [--page-max:40rem]">
        <ClaimApp />
      </main>
    </div>
  ));
}

beforeEach(() => {
  authFetch.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setThemePreference("system");
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

describe.each(LOOKS)("a vendor's member, $viewport.name $theme", (look) => {
  it("reads a colleague's reply under their name, and their own after it marked as theirs", async () => {
    answers(
      enquiry(
        {},
        {
          messages: [
            message({ id: "a", body: FIRST, createdAt: yesterday(9, 12) }),
            message({
              id: "b",
              side: "vendor",
              senderName: "Priya Raman",
              body: "It is! I'll hold it for you until Friday.",
              createdAt: yesterday(9, 40),
            }),
            message({
              id: "c",
              side: "vendor",
              mine: true,
              senderName: "Rosewood Events",
              body: "Hello from me too. Would you like to come and see it?",
              createdAt: yesterday(9, 52),
            }),
          ].toReversed(),
        },
      ),
    );
    await openThread(look);
    const row = (words: RegExp) => screen.getByText(words).closest("li")!.getBoundingClientRect();
    await screen.findByText(/hold it for you/, {}, { timeout: 5_000 });
    expect(row(/hold it for you/).right).toBe(row(/Hello from me too/).right);
    expect(row(/first Saturday/).left).toBeLessThan(row(/hold it for you/).left);
    expect([...document.querySelectorAll("[data-sender]")].map((el) => el.textContent)).toEqual([
      "Priya Raman",
      "You",
    ]);
    await picture("named", look);
  });

  it("reads the reply of a colleague with no name, and their own after it", async () => {
    answers(
      enquiry(
        {},
        {
          messages: [
            message({ id: "a", body: FIRST, createdAt: yesterday(9, 12) }),
            message({
              id: "b",
              side: "vendor",
              body: "It is! I'll hold it for you until Friday.",
              createdAt: yesterday(9, 40),
            }),
            message({
              id: "c",
              side: "vendor",
              mine: true,
              body: "Hello from me too. Would you like to come and see it?",
              createdAt: yesterday(9, 52),
            }),
          ].toReversed(),
        },
      ),
    );
    await openThread(look);
    await screen.findByText(/hold it for you/, {}, { timeout: 5_000 });
    expect([...document.querySelectorAll("[data-sender]")].map((el) => el.textContent)).toEqual([
      "A colleague",
      "You",
    ]);
    await picture("unnamed", look);
  });

  it("whose quote a colleague's has just moved under is told so on the form, and sees theirs", async () => {
    const asked = message({ id: "a", body: FIRST, createdAt: yesterday(9, 12) });
    const theirs = message({
      id: "b",
      side: "vendor",
      senderName: "Priya Raman",
      body: "Quote: A$4,800.00",
      createdAt: yesterday(9, 40),
    });
    let messages = [asked];
    answers({
      ...enquiry({}, {}),
      [`/api/vendor/enquiries/${ENQUIRY.id}/messages`]: () =>
        json({ messages, ended: false, quotedMinor: messages.length > 1 ? 480_000 : null }),
      [`/api/vendor/enquiries/${ENQUIRY.id}/quote`]: () => {
        messages = [theirs, asked];
        return json({ error: "quote_changed", quotedMinor: 480_000 }, 409);
      },
    });
    await openThread(look);
    await screen.findByText(/first Saturday/, {}, { timeout: 5_000 });
    const amount = screen.getByRole<HTMLInputElement>("spinbutton");
    fireEvent.input(amount, { target: { value: "5200" } });
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send quote" }).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send quote" }));
    await screen.findByText("Quote: A$4,800.00");
    const said = await screen.findAllByText(
      /^Someone at your organisation has just quoted A\$4,800\.00\. Check the conversation before you send yours\.$/,
    );
    expect(said).toHaveLength(1);
    expect(amount.value).toBe("5200");
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    await picture("quote-changed", look);
  });

  it("is told an enquiry still opening will be emailed about", async () => {
    answers(
      enquiry(
        { canReply: false, willEmail: true },
        { messages: [message({ id: "pending", body: FIRST })] },
      ),
    );
    await openThread(look);
    await screen.findByText(/We'll email you when you can reply\.$/, {}, { timeout: 5_000 });
    expect(screen.queryByRole("textbox")).toBeNull();
    await picture("opening", look);
  });

  it("is told an enquiry sent by email is not answered here", async () => {
    answers(
      enquiry(
        { canReply: false, routing: "email", emailed: true },
        { messages: [message({ id: "pending", body: FIRST })] },
      ),
    );
    await openThread(look);
    await screen.findByText(/goes out by email/, {}, { timeout: 5_000 });
    expect(screen.queryByRole("textbox")).toBeNull();
    await picture("emailed", look);
  });

  it("is told why a conversation ended", async () => {
    answers(enquiry({}, { messages: [], ended: true }));
    await openThread(look);
    await screen.findByText(ENDED, {}, { timeout: 5_000 });
    expect(screen.queryByText("Send a quote")).toBeNull();
    await picture("ended", look);
  });

  it("who is not an admin reads the listing", async () => {
    answers({
      [`/api/vendor/orgs/${ORGS[0]!.id}/listing`]: () =>
        json({
          listing: { ...LISTING, priceMinMinor: 250_000, priceMaxMinor: 900_000 },
          canEdit: false,
        }),
    });
    await dress(look);
    history.replaceState(null, "", `/#/orgs/${ORGS[0]!.id}`);
    render(() => (
      <div class="@container/frame">
        <VendorApp />
      </div>
    ));
    await screen.findByRole("link", { name: /^An admin of this/ }, { timeout: 5_000 });
    expect(screen.queryByRole("textbox")).toBeNull();
    await picture("listing", look);
  });

  it.each([
    {
      who: "who is not an admin is refused a claim, and the invite stays",
      refusal: () => json({ error: "forbidden" }, 403),
      said: /An admin of Rosewood Barn has to claim/,
      state: "claim-refused",
      links: [],
    },
    {
      who: "whose claim fails for a reason that can pass is told so, and the invite stays",
      refusal: () => json({ error: "Internal error" }, 500),
      said: /Your claim didn't go through\. Your invite still works, so pick the organisation again\.$/,
      state: "claim-failed",
      links: [],
    },
    {
      who: "whose claim loses its answer is pointed to Listings, and the invite stays",
      refusal: () => {
        throw new TypeError("Failed to fetch");
      },
      said: /We couldn't tell whether your claim went through\. Check your listings before you try again\.$/,
      state: "claim-answer-lost",
      links: [["Check your listings", "/"]],
    },
  ])("$who", async ({ refusal, said, state, links }) => {
    answers({ "/api/vendor/claims/tok/consume": refusal });
    vi.stubGlobal("fetch", async () => invite());
    parkToken();
    await openClaim(look);
    fireEvent.click(
      await screen.findByRole("button", { name: /Rosewood Barn/ }, { timeout: 5_000 }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(said);
    expect(
      Array.from(alert.querySelectorAll("a"), (a) => [a.textContent, a.getAttribute("href")]),
    ).toEqual(links);
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("tok");
    await picture(state, look);
  });

  it("whose invite could not be read is told so, and nothing moves while it is read again", async () => {
    const answer: ((response: Response) => void)[] = [];
    vi.stubGlobal("fetch", () => new Promise<Response>((land) => answer.push(land)));
    const refused = () => json({ error: "Internal error" }, 500);
    parkToken();
    await openClaim(look);
    await waitFor(() => expect(answer).toHaveLength(1));
    answer[0]!(refused());
    const alert = await screen.findByRole("alert", {}, { timeout: 5_000 });
    expect(alert.textContent).toBe("Error: We couldn't open your invite.");
    expect(sessionStorage.getItem("cire.vendor.claim-token")).toBe("tok");
    await picture("claim-unread", look);

    const button = screen.getByRole("button", { name: "Try again" });
    const box = alert.parentElement!.parentElement!;
    const places = () =>
      [box, button, button.firstElementChild!.firstElementChild!, alert.lastElementChild!].map(
        (el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return el.tagName === "SPAN" && button.contains(el)
            ? { x, y, height }
            : { x, y, width, height };
        },
      );
    const atRest = places();
    button.focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("button", { name: "Checking…" });
    expect(places()).toEqual(atRest);
    expect(document.activeElement).toBe(button);
    expect(screen.queryByText("Checking invite…")).toBeNull();
    await picture("claim-retrying", look);

    answer[1]!(refused());
    await screen.findByRole("button", { name: "Try again" });
    expect(places()).toEqual(atRest);
    expect(document.activeElement).toBe(button);

    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(answer).toHaveLength(3));
    answer[2]!(invite());
    const name = await screen.findByText(LISTING_NAME);
    expect(screen.queryByRole("alert")).toBeNull();
    const focused = document.activeElement!;
    expect(focused.contains(name)).toBe(true);
    expect(getComputedStyle(focused).outline).toMatch(/solid 2px$/);
    expect(getComputedStyle(focused).borderRadius).toBe(
      getComputedStyle(focused.firstElementChild!).borderRadius,
    );
  });

  it("whose link turns out to be dead is taken to the line that says so", async () => {
    const answer: ((response: Response) => void)[] = [];
    vi.stubGlobal("fetch", () => new Promise<Response>((land) => answer.push(land)));
    parkToken();
    await openClaim(look);
    await waitFor(() => expect(answer).toHaveLength(1));
    answer[0]!(json({ error: "Internal error" }, 500));
    (await screen.findByRole("button", { name: "Try again" })).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(answer).toHaveLength(2));
    answer[1]!(json({ error: "claim_not_found" }, 404));
    const dead = await screen.findByText(/no longer valid/);
    const focused = document.activeElement!;
    expect(focused.contains(dead)).toBe(true);
    expect(focused).not.toBe(document.body);
    expect(getComputedStyle(focused).outline).toMatch(/solid 2px$/);
    expect(getComputedStyle(focused).borderRadius).toBe(
      getComputedStyle(focused.firstElementChild!).borderRadius,
    );
  });

  it.each([
    {
      why: "someone who is not an admin",
      refusal: () => json({ error: "forbidden" }, 403),
      state: "claim-long-name",
    },
    {
      why: "an organisation with a listing",
      refusal: () => json({ error: "org_has_listing" }, 409),
      state: "claim-long-name-listed",
    },
  ])(
    "keeps a long name inside every box of a claim refused for $why",
    async ({ refusal, state }) => {
      answers({
        "/api/vendor/orgs": () =>
          json({ organisations: [{ ...ORGS[0]!, name: LONG, handle: "w".repeat(30) }, ORGS[1]!] }),
        "/api/vendor/claims/tok/consume": refusal,
      });
      vi.stubGlobal("fetch", async () => invite(LONG));
      parkToken();
      await openClaim(look);
      const org = await screen.findByRole("button", { name: new RegExp(LONG) }, { timeout: 5_000 });
      fireEvent.click(org);
      const alert = await screen.findByRole("alert");
      const card = screen.getByText("You've been invited to claim").parentElement!;
      for (const box of [alert, org, card]) {
        expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
      }
      await picture(state, look);
    },
  );

  it.each(["listing", "availability"])(
    "keeps a long name inside the note over a claim waiting to be confirmed, %s",
    async (view) => {
      answers({
        "/api/vendor/orgs": () => json({ organisations: [{ ...ORGS[0]!, name: LONG }] }),
        [`/api/vendor/orgs/${ORGS[0]!.id}/listing`]: () =>
          json({ listing: { ...LISTING, awaitingConfirmation: true }, canEdit: false }),
        [`/api/vendor/orgs/${ORGS[0]!.id}/availability`]: () =>
          json({ availability: { state: "awaiting_confirmation", days: [], maxNewDays: 0 } }),
      });
      await dress(look);
      history.replaceState(
        null,
        "",
        `/#/orgs/${ORGS[0]!.id}${view === "availability" ? "/availability" : ""}`,
      );
      render(() => (
        <div class="@container/frame">
          <VendorApp />
        </div>
      ));
      const words = await screen.findByText(/^Awaiting confirmation\./, {}, { timeout: 5_000 });
      const note = words.closest("div")!.parentElement!;
      expect(note.textContent).toContain(LONG);
      expect(note.scrollWidth).toBeLessThanOrEqual(note.clientWidth);
      const root = document.documentElement;
      expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    },
  );
});
