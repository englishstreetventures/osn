import { derivePalette, PALETTE_PRESETS } from "@cire/theme";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { render, cleanup, fireEvent, waitFor } from "@tools/solid-testing";
import { createRenderEffect, flush } from "solid-js";
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from "vitest";

import { noteClaimed } from "../../../src/components/claim-session";
import type { InviteSync } from "../../../src/components/claim-session";
import { TOTAL_DURATION_MS } from "../../../src/components/rsvp-responded";
import type { ClaimResult, FamilyMember, RsvpSummary } from "../../../src/components/types";
import InvitePage from "../../../src/frames/classic/InvitePage";
import type { RevealHooks } from "../../../src/frames/classic/UnlockReveal.motion";
import { noSession, withSession } from "../../test-support/claim-fetch";

vi.mock("../../../src/frames/classic/UnlockReveal.motion", () => ({
  unlockRevealSequence: vi.fn(() => Promise.resolve()),
}));

const capturedProps: { value: Record<string, unknown> | null } = { value: null };

vi.mock("../../../src/components/EventSheet", () => ({
  EventSheet: (props: Record<string, unknown>) => {
    capturedProps.value = props;
    return <div data-testid={`${String(props.panel)}-sheet-stub`} />;
  },
}));

function saveLands(rsvps: RsvpSummary[]) {
  const sheet = capturedProps.value!;
  (sheet.onSubmitted as InviteSync["takeSaved"])(rsvps, undefined, sheet.members as FamilyMember[]);
}

const turnstileThemes: (string | undefined)[] = [];

vi.mock("../../../src/components/TurnstileWidget", () => ({
  turnstileEnabled: () => false,
  TurnstileWidget: (props: { theme?: string }) => {
    createRenderEffect(
      () => props.theme,
      (theme) => {
        turnstileThemes.push(theme);
      },
    );
    return null;
  },
}));

vi.mock("../../../src/components/PulseAccountLink", () => ({
  PulseAccountLink: () => <div data-testid="pulse-account-link-stub" />,
}));

vi.mock("@shared/toast", () => ({
  Toaster: () => <div data-testid="toaster-stub" />,
  toast: { success: vi.fn(), error: vi.fn() },
}));

const claim: ClaimResult = {
  householdReplied: true,
  publicId: "SHARMA-JOY-RK97",
  familyName: "Sharma",
  accountLink: { enabled: true, signedIn: false, linkedGuestIds: [] },
  member: { guestId: "guest-1" },
  members: [
    {
      guestId: "guest-1",
      firstName: "Priya",
      lastName: "Sharma",
      nickname: null,
      eventIds: ["event-1"],
    },
  ],
  events: [
    {
      id: "event-1",
      name: "Mehndi",
      description: "Henna evening",
      startAt: "2026-09-18T16:00:00+10:00",
      endAt: "2026-09-18T22:00:00+10:00",
      timezone: "Australia/Sydney",
      address: "Sharma Residence",
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
      imageUrl: null,
    },
  ],
  rsvps: [
    {
      guestId: "guest-1",
      eventId: "event-1",
      status: "attending",
      dietary: "Vegetarian",
      dietaryPresets: [],
      consentCurrent: true,
    },
  ],
};

const claimTwoEvents: ClaimResult = {
  ...claim,
  members: [{ ...claim.members[0]!, eventIds: ["event-1", "event-2"] }],
  events: [
    ...claim.events,
    {
      id: "event-2",
      name: "Reception",
      description: "The big night",
      startAt: "2026-09-19T18:00:00+10:00",
      endAt: "2026-09-19T23:00:00+10:00",
      timezone: "Australia/Sydney",
      address: "Grand Hall",
      dressCodeDescription: null,
      dressCodePalette: null,
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 1,
      imageUrl: null,
    },
  ],
};

function respondButtonFor(container: HTMLElement, eventName: string) {
  const card = [...container.querySelectorAll("[data-event-card]")].find((el) =>
    el.textContent?.includes(eventName),
  ) as HTMLElement;
  return [...card.querySelectorAll("button")].find(
    (b) => b.textContent === "Respond" || b.textContent === "RSVP given",
  ) as HTMLButtonElement;
}

function detailsButtonFor(container: HTMLElement, eventName: string) {
  const card = [...container.querySelectorAll("[data-event-card]")].find((el) =>
    el.textContent?.includes(eventName),
  ) as HTMLElement;
  return [...card.querySelectorAll("button")].find(
    (b) => b.textContent === "Event details",
  ) as HTMLButtonElement;
}

describe("InvitePage", () => {
  beforeAll(async () => {
    await import("../../../src/components/EventCard");
  });

  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute("style");
    capturedProps.value = null;
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("orders each card's actions Event details then Respond", async () => {
    vi.stubGlobal(
      "fetch",
      noSession(
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(claim), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );

    const { getByText, getByPlaceholderText, container } = render(() => (
      <InvitePage apiUrl="https://api.test" />
    ));

    fireEvent.input(getByPlaceholderText(/PATEL-JOY/), { target: { value: "SHARMA-JOY-RK97" } });
    fireEvent.click(getByText("Open invitation"));
    await waitFor(() => expect(container.querySelector("[data-event-card]")).toBeTruthy(), {
      timeout: 2000,
    });

    for (const card of container.querySelectorAll("[data-event-card]")) {
      expect([...card.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
        "Event details",
        "RSVP given",
      ]);
    }
  });

  it("auto-claims from a ?code= deep-link, shows the preview banner, and keeps RSVP interactive as a no-op", async () => {
    const previewClaim: ClaimResult = { ...claim, preview: true };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(previewClaim), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", noSession(fetchMock));
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByText, findByRole, getByTestId } = render(() => (
      <InvitePage apiUrl="https://api.test" />
    ));

    await waitFor(() => expect(getByText(/Preview mode/i)).toBeTruthy(), { timeout: 2000 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      publicId: "HOST-ABCDEF0123456789ABCDEF01",
    });

    const respond = (await findByRole(
      "button",
      { name: "RSVP given" },
      { timeout: 2000 },
    )) as HTMLButtonElement;
    expect(respond.disabled).toBe(false);

    fireEvent.click(respond);
    await waitFor(() => expect(getByTestId("rsvp-sheet-stub")).toBeTruthy());
    expect(capturedProps.value?.preview).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(window.location.search).not.toContain("code");
  });

  it("applies the section tone to the events section and the palette to the root", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ...claim, preview: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", noSession(fetchMock));
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByText } = render(() => (
      <InvitePage
        apiUrl="https://api.test"
        theme={{
          headingFont: null,
          bodyFont: null,
          palette: { gilt: "#abcdef", card: "oklch(30% 0.02 150)" },
          tones: { details: "card" },
        }}
      />
    ));

    await waitFor(() => expect(getByText("Your Events")).toBeTruthy(), { timeout: 2000 });

    const section = getByText("Your Events").closest("section") as HTMLElement;
    expect(section.style.getPropertyValue("--invite-section-bg")).toBe("var(--color-surface)");
    expect(section.style.getPropertyValue("background-color")).toBe("var(--invite-section-bg)");
    const root = document.documentElement.style;
    await waitFor(() =>
      expect(root.getPropertyValue("--color-gold")).toBe(
        derivePalette({ gilt: "#abcdef", card: "oklch(30% 0.02 150)" })["--color-gold"],
      ),
    );
    expect(root.getPropertyValue("--color-surface")).toBe(
      derivePalette({ gilt: "#abcdef", card: "oklch(30% 0.02 150)" })["--color-surface"],
    );
  });

  it("renders the organiser's events-section header copy, and the defaults when unset", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ...claim, preview: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", noSession(fetchMock));
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByText, queryByText } = render(() => (
      <InvitePage
        apiUrl="https://api.test"
        details={{ eyebrow: "Join The Celebration", heading: "The Festivities" }}
      />
    ));

    await waitFor(() => expect(getByText("The Festivities")).toBeTruthy(), { timeout: 2000 });
    expect(getByText("Join The Celebration")).toBeTruthy();
    expect(queryByText("Your Events")).toBeNull();
    expect(queryByText("Celebrate With Us")).toBeNull();
  });

  it("threads the details theme into the sheet opened from Respond, so it follows the section", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ...claim, preview: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", noSession(fetchMock));
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByRole, getByTestId } = render(() => (
      <InvitePage
        apiUrl="https://api.test"
        theme={{
          headingFont: null,
          bodyFont: null,
          palette: { gilt: "#abcdef" },
          tones: { details: "raised" },
        }}
      />
    ));

    await waitFor(() => expect(getByRole("button", { name: "RSVP given" })).toBeTruthy(), {
      timeout: 2000,
    });
    fireEvent.click(getByRole("button", { name: "RSVP given" }));
    await waitFor(() => expect(getByTestId("rsvp-sheet-stub")).toBeTruthy());

    const themeVars = capturedProps.value?.themeVars as Record<string, string>;
    expect(themeVars["--invite-section-bg"]).toBe("var(--color-surface-raised)");
  });

  it("opens the sheet on the panel whose button was pressed, every time", async () => {
    vi.stubGlobal(
      "fetch",
      noSession(
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ ...claim, preview: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { container, getByTestId } = render(() => (
      <InvitePage apiUrl="https://api.test" siteUrl="https://invite.example.com/w" />
    ));
    await waitFor(() => expect(container.querySelector("[data-event-card]")).toBeTruthy());

    fireEvent.click(respondButtonFor(container, "Mehndi"));
    await waitFor(() => expect(getByTestId("rsvp-sheet-stub")).toBeTruthy());
    expect(capturedProps.value!.panel).toBe("rsvp");
    expect((capturedProps.value!.event as { id: string }).id).toBe("event-1");
    expect(capturedProps.value!.siteUrl).toBe("https://invite.example.com/w");

    (capturedProps.value!.onClose as () => void)();
    await waitFor(() => expect(container.querySelector("[data-testid$='-sheet-stub']")).toBeNull());
    fireEvent.click(detailsButtonFor(container, "Mehndi"));
    await waitFor(() => expect(getByTestId("details-sheet-stub")).toBeTruthy());
    expect(capturedProps.value!.panel).toBe("details");

    (capturedProps.value!.onClose as () => void)();
    fireEvent.click(respondButtonFor(container, "Mehndi"));
    await waitFor(() => expect(getByTestId("rsvp-sheet-stub")).toBeTruthy());
    expect(capturedProps.value!.panel).toBe("rsvp");
  });

  it("applies the welcome tone to the code entry + welcome banner", () => {
    const { getByText } = render(() => (
      <InvitePage
        apiUrl="https://api.test"
        theme={{
          headingFont: null,
          bodyFont: null,
          palette: { gilt: "#7a9e7e", card: "oklch(30% 0.02 150)" },
          tones: { welcome: "card" },
        }}
      />
    ));

    const section = getByText("Enter your code").closest("section") as HTMLElement;
    expect(section.style.getPropertyValue("--invite-section-bg")).toBe("var(--color-surface)");
    expect(section.style.getPropertyValue("background-color")).toBe("var(--invite-section-bg)");
    expect(document.documentElement.style.getPropertyValue("--color-gold")).toBe(
      derivePalette({ gilt: "#7a9e7e", card: "oklch(30% 0.02 150)" })["--color-gold"],
    );
  });

  it("draws the claim form's challenge in the welcome section's scheme", () => {
    const blank = { headingFont: null, bodyFont: null };
    render(() => <InvitePage apiUrl="https://api.test" />);
    expect(turnstileThemes.at(-1)).toBe("dark");
    cleanup();
    render(() => (
      <InvitePage apiUrl="https://api.test" theme={{ ...blank, palettePreset: "chapel" }} />
    ));
    expect(turnstileThemes.at(-1)).toBe("light");
    cleanup();
    render(() => (
      <InvitePage
        apiUrl="https://api.test"
        theme={{
          ...blank,
          palettePreset: "chapel",
          palette: { card: "oklch(25% 0.03 85)" },
          tones: { welcome: "card" },
        }}
      />
    ));
    expect(turnstileThemes.at(-1)).toBe("dark");
  });

  it("hands the challenge a theme the browser-side retry brings in later", async () => {
    turnstileThemes.length = 0;
    const retried = {
      details: { eyebrow: null, heading: null },
      welcome: { message: null },
      theme: { headingFont: null, bodyFont: null, palettePreset: "chapel" },
    };
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(retried), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", noSession(fetchMock));

    render(() => <InvitePage apiUrl="https://api.test" slug="cire-wedding" inviteMissing />);

    await waitFor(() => expect(turnstileThemes).toEqual(["dark", "light"]));
  });

  it("ignores a malicious welcome colour from the browser-side retry (never reaches the code-entry DOM)", async () => {
    const liveInvite = {
      theme: {
        headingFont: null,
        bodyFont: null,
        palette: {
          gilt: "red;background:url(https://evil.example)",
          card: "oklch(30% 0.02 150)",
        },
        tones: { welcome: "card" },
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(liveInvite), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", noSession(fetchMock));

    const { getByText } = render(() => (
      <InvitePage apiUrl="https://api.test" slug="cire-wedding" inviteMissing />
    ));

    getByText("Enter your code");
    const root = document.documentElement.style;
    await waitFor(() =>
      expect(root.getPropertyValue("--color-surface")).toBe(
        derivePalette({ card: "oklch(30% 0.02 150)" })["--color-surface"],
      ),
    );
    expect(root.getPropertyValue("--color-gold")).toBe(
      derivePalette(PALETTE_PRESETS.evergreen)["--color-gold"],
    );
  });

  it("renders the code entry untouched when the theme carries no tones", () => {
    const { getByText } = render(() => (
      <InvitePage apiUrl="https://api.test" theme={{ headingFont: null, bodyFont: null }} />
    ));

    const section = getByText("Enter your code").closest("section") as HTMLElement;
    expect(section.style.getPropertyValue("--invite-section-bg")).toBe("var(--color-bg)");
  });

  it("ignores a malicious seed (never reaches the rendered CSS)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ...claim, preview: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", noSession(fetchMock));
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByText } = render(() => (
      <InvitePage
        apiUrl="https://api.test"
        theme={{
          headingFont: null,
          bodyFont: null,
          palette: { gilt: "red;background:url(https://evil.example)" },
        }}
      />
    ));

    await waitFor(() => expect(getByText("Your Events")).toBeTruthy(), { timeout: 2000 });
    expect(document.documentElement.style.getPropertyValue("--color-gold")).toBe(
      derivePalette(PALETTE_PRESETS.evergreen)["--color-gold"],
    );
  });

  it("paints the retried theme + copy when the route had no payload", async () => {
    const liveInvite = {
      hero: { title: null, subtitle: null, imageUrl: null },
      story: { eyebrow: null, heading: null, body: null, imageUrl: null },
      details: { eyebrow: "Join The Celebration", heading: "The Festivities" },
      welcome: { message: null },
      theme: { headingFont: null, bodyFont: null, palette: { gilt: "#00ff00" } },
    };
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/invite/")) {
        return Promise.resolve(
          new Response(JSON.stringify(liveInvite), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ...claim, preview: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", noSession(fetchMock));
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByText, queryByText } = render(() => (
      <InvitePage apiUrl="https://api.test" slug="cire-wedding" inviteMissing />
    ));

    await waitFor(() => expect(getByText("The Festivities")).toBeTruthy(), { timeout: 2000 });
    expect(getByText("Join The Celebration")).toBeTruthy();
    expect(queryByText("Your Events")).toBeNull();

    await waitFor(() =>
      expect(document.documentElement.style.getPropertyValue("--color-gold")).toBe(
        derivePalette({ gilt: "#00ff00" })["--color-gold"],
      ),
    );
  });

  it("keeps the built-in defaults when the retry fails (non-OK)", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/invite/")) {
        return Promise.resolve(new Response("nope", { status: 500 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ...claim, preview: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", noSession(fetchMock));
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByText } = render(() => (
      <InvitePage apiUrl="https://api.test" slug="cire-wedding" inviteMissing />
    ));

    await waitFor(() => expect(getByText("Your Events")).toBeTruthy(), { timeout: 2000 });
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/invite/")),
    ).toHaveLength(1);
    expect(getByText("Celebrate With Us")).toBeTruthy();
    expect(document.documentElement.style.getPropertyValue("--color-gold")).toBe(
      derivePalette(PALETTE_PRESETS.evergreen)["--color-gold"],
    );
  });

  it("fetches no invite when the route's payload came as props", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/invite/")) {
        return Promise.resolve(
          new Response(JSON.stringify({ details: { eyebrow: null, heading: "Fetched" } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ...claim, preview: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", noSession(fetchMock));
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByText, queryByText } = render(() => (
      <InvitePage
        apiUrl="https://api.test"
        slug="cire-wedding"
        theme={{ headingFont: null, bodyFont: null, palette: { gilt: "#abcdef" } }}
        details={{ eyebrow: "SSR Eyebrow", heading: "SSR Heading" }}
      />
    ));

    await waitFor(() => expect(getByText("SSR Heading")).toBeTruthy(), { timeout: 2000 });
    expect(queryByText("Fetched")).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/invite/"))).toBe(false);
    expect(document.documentElement.style.getPropertyValue("--color-gold")).toBe(
      derivePalette({ gilt: "#abcdef" })["--color-gold"],
    );
  });

  it("'Sign out' returns to the code form and clears the claimed invite", async () => {
    vi.stubGlobal(
      "fetch",
      noSession(
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(claim), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );

    const { getByText, getByPlaceholderText, queryByText } = render(() => (
      <InvitePage apiUrl="https://api.test" />
    ));

    fireEvent.input(getByPlaceholderText(/PATEL-JOY/), { target: { value: "SHARMA-JOY-RK97" } });
    fireEvent.click(getByText("Open invitation"));

    await waitFor(() => expect(getByText("Welcome back to your invite, Priya")).toBeTruthy(), {
      timeout: 2000,
    });

    fireEvent.click(getByText(/Sign out/));

    await waitFor(() => expect(getByText("Enter your code")).toBeTruthy());
    expect(queryByText(/Welcome back/)).toBeNull();
    expect(queryByText("Mehndi")).toBeNull();

    const input = getByPlaceholderText(/PATEL-JOY/) as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.disabled).toBe(false);
    const submit = getByText("Open invitation") as HTMLButtonElement;
    expect(submit.textContent).toBe("Open invitation");
    expect(submit.disabled).toBe(true);
    fireEvent.input(input, { target: { value: "OKAFOR-LILY-AB12CD" } });
    expect(submit.disabled).toBe(false);

    expect(document.activeElement).toBe(input);
  });

  it("can actually claim a second, different household after the reset", async () => {
    const otherClaim: ClaimResult = {
      ...claim,
      publicId: "OKAFOR-LILY-AB12CD",
      familyName: "Okafor",
      members: [
        {
          guestId: "guest-9",
          firstName: "Chidi",
          lastName: "Okafor",
          nickname: null,
          eventIds: ["event-1"],
        },
      ],
      rsvps: [],
      householdReplied: false,
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(claim), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValue(
        new Response(JSON.stringify(otherClaim), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", noSession(fetchMock));

    const { getByText, getByPlaceholderText } = render(() => (
      <InvitePage apiUrl="https://api.test" />
    ));

    fireEvent.input(getByPlaceholderText(/PATEL-JOY/), { target: { value: "SHARMA-JOY-RK97" } });
    fireEvent.click(getByText("Open invitation"));
    await waitFor(() => expect(getByText("Welcome back to your invite, Priya")).toBeTruthy(), {
      timeout: 2000,
    });

    fireEvent.click(getByText(/Sign out/));
    await waitFor(() => expect(getByText("Enter your code")).toBeTruthy());

    fireEvent.input(getByPlaceholderText(/PATEL-JOY/), { target: { value: "OKAFOR-LILY-AB12CD" } });
    fireEvent.click(getByText("Open invitation"));

    await waitFor(() => expect(getByText(/Dear Chidi/)).toBeTruthy(), { timeout: 2000 });
    const claimPosts = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/claim"));
    expect(claimPosts).toHaveLength(2);
    expect(JSON.parse((claimPosts[1]![1] as RequestInit).body as string)).toEqual({
      publicId: "OKAFOR-LILY-AB12CD",
    });
  });

  it("a reset during the unlock choreography is not undone by its trailing setRevealed", async () => {
    const { unlockRevealSequence } =
      await import("../../../src/frames/classic/UnlockReveal.motion");
    let releaseSequence: (() => void) | undefined;
    vi.mocked(unlockRevealSequence).mockImplementationOnce(
      async (_welcome: unknown, _events: unknown, hooks?: unknown) => {
        (hooks as { onFormHidden?: () => void } | undefined)?.onFormHidden?.();
        await new Promise<void>((resolve) => (releaseSequence = resolve));
      },
    );

    vi.stubGlobal(
      "fetch",
      noSession(
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(claim), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );

    const { getByText, getByPlaceholderText, queryByText } = render(() => (
      <InvitePage apiUrl="https://api.test" />
    ));

    fireEvent.input(getByPlaceholderText(/PATEL-JOY/), { target: { value: "SHARMA-JOY-RK97" } });
    fireEvent.click(getByText("Open invitation"));

    await waitFor(() => expect(releaseSequence).toBeDefined(), { timeout: 2000 });
    expect(getByText("Welcome back to your invite, Priya")).toBeTruthy();
    fireEvent.click(getByText(/Sign out/));

    releaseSequence?.();
    await waitFor(() => expect(getByText("Enter your code")).toBeTruthy());
    expect(queryByText(/Welcome back/)).toBeNull();
    expect((getByPlaceholderText(/PATEL-JOY/) as HTMLInputElement).disabled).toBe(false);
  });

  it("hides the Pulse account-link affordance in preview mode", async () => {
    vi.stubGlobal(
      "fetch",
      noSession(
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ ...claim, preview: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { getByText, queryByTestId } = render(() => <InvitePage apiUrl="https://api.test" />);

    await waitFor(() => expect(getByText(/Preview mode/i)).toBeTruthy(), { timeout: 2000 });
    expect(queryByTestId("pulse-account-link-stub")).toBeNull();
  });

  it("threads existingRsvps, apiUrl, members and onSubmitted into the event sheet", async () => {
    vi.stubGlobal(
      "fetch",
      noSession(
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(claim), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );

    const { getByText, getByPlaceholderText } = render(() => (
      <InvitePage apiUrl="https://api.test" />
    ));

    fireEvent.input(getByPlaceholderText(/PATEL-JOY/), {
      target: { value: "SHARMA-JOY-RK97" },
    });
    fireEvent.click(getByText("Open invitation"));

    await waitFor(() => expect(getByText("RSVP given")).toBeTruthy(), { timeout: 2000 });
    fireEvent.click(getByText("RSVP given"));

    await waitFor(() => expect(capturedProps.value).not.toBeNull());

    const props = capturedProps.value!;
    expect(props.apiUrl).toBe("https://api.test");
    expect(props.members).toEqual(claim.members);
    expect(props.existingRsvps).toEqual(claim.rsvps);
    expect(typeof props.onSubmitted).toBe("function");
    expect(typeof props.onClose).toBe("function");

    const updated: RsvpSummary[] = [
      {
        guestId: "guest-1",
        eventId: "event-1",
        status: "declined",
        dietary: "",
        dietaryPresets: [],
        consentCurrent: false,
      },
    ];
    saveLands(updated);

    (props.onClose as () => void)();
    capturedProps.value = null;
    await waitFor(() => expect(getByText("RSVP given")).toBeTruthy());
    fireEvent.click(getByText("RSVP given"));

    await waitFor(() => expect(capturedProps.value).not.toBeNull());
    expect(capturedProps.value!.existingRsvps).toEqual(updated);
  });

  it("puts a guest named in the welcome panel into the Respond dialog", async () => {
    const permitted: ClaimResult = {
      ...claim,
      members: [{ ...claim.members[0]!, plusOneAllowed: true, plusOneOf: null }],
    };
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/plus-one/guest-1") && init?.method === "PUT") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              plusOne: {
                guestId: "guest-sam",
                firstName: "Sam",
                lastName: "Park",
                plusOneOf: "guest-1",
                eventIds: ["event-1"],
              },
              created: true,
              dietaryCleared: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify(permitted), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", noSession(fetchMock as typeof fetch));

    const { getByText, getByRole, getByPlaceholderText, findByLabelText } = render(() => (
      <InvitePage apiUrl="https://api.test" />
    ));
    fireEvent.input(getByPlaceholderText(/PATEL-JOY/), { target: { value: "SHARMA-JOY-RK97" } });
    fireEvent.click(getByText("Open invitation"));

    fireEvent.input(await findByLabelText("First name", {}, { timeout: 2000 }), {
      target: { value: "Sam" },
    });
    fireEvent.input(await findByLabelText("Last name"), { target: { value: "Park" } });
    fireEvent.click(getByText("Add guest"));
    await waitFor(() => expect(getByText("Sam Park")).toBeTruthy());

    fireEvent.click(getByRole("button", { name: "RSVP given" }));
    await waitFor(() => expect(capturedProps.value).not.toBeNull());
    const members = capturedProps.value!.members as ClaimResult["members"];
    expect(members.map((m) => m.guestId)).toEqual(["guest-1", "guest-sam"]);
  });

  it("hides the closing section until the guest claims their code, then shows it", async () => {
    const claimed = {
      ...claim,
      preview: true,
      closing: { message: "No boxed gifts please", imageUrl: null, imageCrop: null },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(claimed), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", noSession(fetchMock));

    const { container, queryByText } = render(() => <InvitePage apiUrl="https://api.test" />);

    expect(container.querySelector("[data-invite-closing]")).toBeNull();
    expect(queryByText("No boxed gifts please")).toBeNull();

    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");
    cleanup();
    const after = render(() => <InvitePage apiUrl="https://api.test" />);

    await waitFor(() =>
      expect(after.container.querySelector("[data-invite-closing]")).toBeTruthy(),
    );
    expect(after.getByText("No boxed gifts please")).toBeTruthy();
  });

  it("renders the closing image on its own, with no note", async () => {
    vi.stubGlobal(
      "fetch",
      noSession(
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              ...claim,
              preview: true,
              closing: {
                message: null,
                imageUrl: "/api/invite/anita-ben/image/footer?v=7",
                imageCrop: null,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        ),
      ),
    );
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { container } = render(() => <InvitePage apiUrl="https://api.test" />);

    const section = await waitFor(() => {
      const el = container.querySelector("[data-invite-closing]");
      expect(el).toBeTruthy();
      return el as HTMLElement;
    });
    const img = section.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(
      "https://api.test/api/invite/anita-ben/image/footer?v=7&variant=card",
    );
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(section.querySelector("p")).toBeNull();
  });

  it("omits a switched-off closing section that has a note", async () => {
    vi.stubGlobal(
      "fetch",
      noSession(
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              ...claim,
              preview: true,
              closing: {
                visible: false,
                message: "No boxed gifts please",
                imageUrl: null,
                imageCrop: null,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        ),
      ),
    );
    window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

    const { container, getByText, queryByText } = render(() => (
      <InvitePage apiUrl="https://api.test" />
    ));

    await waitFor(() => expect(getByText(/Preview mode/i)).toBeTruthy(), { timeout: 2000 });
    expect(container.querySelector("[data-invite-closing]")).toBeNull();
    expect(queryByText("No boxed gifts please")).toBeNull();
  });

  describe("FAQ section", () => {
    beforeAll(async () => {
      await import("../../../src/frames/classic/FaqSection");
    });

    const FAQ = {
      visible: true,
      entries: [
        {
          id: "faq_a",
          question: "Is there parking?",
          answer: "Yes — sixty spaces.\nThe overflow lot is next door.",
        },
        { id: "faq_b", question: "Are children invited?", answer: "To the ceremony." },
      ],
    };

    async function claimWith(extra: Record<string, unknown>) {
      vi.stubGlobal(
        "fetch",
        noSession(
          vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ ...claim, preview: true, ...extra }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          ),
        ),
      );
      window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");
      const view = render(() => <InvitePage apiUrl="https://api.test" />);
      await waitFor(() => expect(view.getByText(/Preview mode/i)).toBeTruthy(), { timeout: 2000 });
      return view;
    }

    const faqSection = (container: HTMLElement) =>
      container.querySelector("[data-invite-faq]") as HTMLElement | null;

    it("is absent before the guest claims their code", () => {
      const { container, queryByText } = render(() => <InvitePage apiUrl="https://api.test" />);
      expect(faqSection(container)).toBeNull();
      expect(queryByText("Questions & Answers")).toBeNull();
    });

    it("renders the questions in order under the events, each a disclosure", async () => {
      const { container, getByRole } = await claimWith({ faq: FAQ });

      const section = await waitFor(() => {
        const el = faqSection(container);
        expect(el).toBeTruthy();
        return el!;
      });
      const heading = getByRole("heading", { level: 2, name: "Questions & Answers" });
      expect(section.getAttribute("aria-labelledby")).toBe(heading.id);
      expect(section.contains(heading)).toBe(true);

      const items = [...section.querySelectorAll("details")];
      expect(
        items.map((d) => d.querySelector("summary")?.textContent?.replace("+", "").trim()),
      ).toEqual(["Is there parking?", "Are children invited?"]);
      expect(items.every((d) => !d.open)).toBe(true);
      const answer = items[0]!.querySelector("p")!;
      expect(answer.textContent).toBe("Yes — sixty spaces.\nThe overflow lot is next door.");
      expect(answer.className).toContain("whitespace-pre-line");
    });

    it("sits after the events and before the closing section", async () => {
      const { container } = await claimWith({
        faq: FAQ,
        closing: { message: "No boxed gifts please", imageUrl: null, imageCrop: null },
      });
      await waitFor(() => expect(faqSection(container)).toBeTruthy());
      const events = container.querySelector("[data-event-card]")!;
      const faq = faqSection(container)!;
      const closing = container.querySelector("[data-invite-closing]")!;
      expect(events.compareDocumentPosition(faq) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(faq.compareDocumentPosition(closing) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("centres its header on the events' column, as this pack's events do", async () => {
      const { container } = await claimWith({ faq: FAQ });
      await waitFor(() => expect(faqSection(container)).toBeTruthy());
      const column = faqSection(container)!.querySelector("h2")!.parentElement!;
      expect(column.className).toContain("text-center");
      expect(column.className).toContain("max-w-column-lg");
      expect(faqSection(container)!.querySelector("[data-faq-list]")!.className).toContain(
        "text-left",
      );
    });

    it("paints the events section's surface — the details tone, not another section's", async () => {
      vi.stubGlobal(
        "fetch",
        noSession(
          vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ ...claim, preview: true, faq: FAQ }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          ),
        ),
      );
      window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");
      const { container, getByText } = render(() => (
        <InvitePage
          apiUrl="https://api.test"
          theme={{ headingFont: null, bodyFont: null, tones: { details: "card" } }}
        />
      ));
      await waitFor(() => expect(faqSection(container)).toBeTruthy(), { timeout: 2000 });

      const faq = faqSection(container)!;
      const events = getByText("Your Events").closest("section") as HTMLElement;
      expect(faq.style.getPropertyValue("--invite-section-bg")).toBe("var(--color-surface)");
      expect(faq.style.getPropertyValue("--invite-section-bg")).toBe(
        events.style.getPropertyValue("--invite-section-bg"),
      );
      expect(faq.style.getPropertyValue("background-color")).toBe("var(--invite-section-bg)");
    });

    it("renders organiser text as text, never as markup", async () => {
      const { container, getByText } = await claimWith({
        faq: {
          visible: true,
          entries: [
            {
              id: "faq_x",
              question: "<img src=x onerror=alert(1)>",
              answer: "<script>alert(1)</script>",
            },
          ],
        },
      });
      await waitFor(() => expect(faqSection(container)).toBeTruthy());
      expect(getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
      expect(getByText("<script>alert(1)</script>")).toBeTruthy();
      expect(faqSection(container)!.querySelector("img, script")).toBeNull();
    });

    it("keeps an open answer open across an RSVP save", async () => {
      const { container, getByRole } = await claimWith({ faq: FAQ });
      await waitFor(() => expect(faqSection(container)).toBeTruthy());
      const details = faqSection(container)!.querySelector("details")!;
      details.open = true;

      await waitFor(() => expect(getByRole("button", { name: "RSVP given" })).toBeTruthy());
      fireEvent.click(getByRole("button", { name: "RSVP given" }));
      await waitFor(() => expect(capturedProps.value).not.toBeNull());
      saveLands([
        {
          guestId: "guest-1",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentCurrent: false,
        },
      ]);

      await waitFor(() => expect(capturedProps.value!.existingRsvps).toBeTruthy());
      const after = faqSection(container)!.querySelector("details")!;
      expect(after).toBe(details);
      expect(after.open).toBe(true);
    });

    it("omits a switched-off FAQ even if entries arrive", async () => {
      const { container, queryByText } = await claimWith({ faq: { ...FAQ, visible: false } });
      expect(faqSection(container)).toBeNull();
      expect(queryByText("Is there parking?")).toBeNull();
    });

    it("omits a FAQ switched on with no entries", async () => {
      const { container } = await claimWith({ faq: { visible: true, entries: [] } });
      expect(faqSection(container)).toBeNull();
    });

    it("omits the FAQ for a claim from an API older than it", async () => {
      const { container } = await claimWith({});
      expect(faqSection(container)).toBeNull();
      expect(container.querySelector("[data-event-card]")).toBeTruthy();
    });

    it("drops a malformed entry and keeps the rest", async () => {
      const { container } = await claimWith({
        faq: {
          visible: true,
          entries: [
            { question: "Is there parking?", answer: "Yes." },
            { question: "Anything else?", answer: "   " },
            { question: 7, answer: "No." },
            "not an entry",
          ],
        },
      });
      await waitFor(() => expect(faqSection(container)).toBeTruthy());
      expect(faqSection(container)!.querySelectorAll("details")).toHaveLength(1);
    });
  });

  describe("RSVP deadline", () => {
    async function claimWithDeadline(
      rsvpDeadline: ClaimResult["rsvpDeadline"],
      extra: Partial<ClaimResult> = {},
    ) {
      vi.stubGlobal(
        "fetch",
        noSession(
          vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ ...claim, preview: true, rsvpDeadline, ...extra }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          ),
        ),
      );
      window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");
      const view = render(() => <InvitePage apiUrl="https://api.test" />);
      await waitFor(() => expect(view.getByText(/Preview mode/i)).toBeTruthy(), { timeout: 2000 });
      return view;
    }

    function soonDeadline(daysAway = 3): ClaimResult["rsvpDeadline"] {
      const closesAt = epochMillisecondsToIso(epochMilliseconds() + daysAway * 86_400_000);
      return {
        date: closesAt.slice(0, 10),
        timezone: "UTC",
        closesAt,
        closed: false,
      };
    }

    function deadlineCopies() {
      return [...document.querySelectorAll("p")].filter((p) =>
        /respond by|RSVP by|RSVPs close/i.test(p.textContent ?? ""),
      );
    }

    function closedBadges() {
      return [...document.querySelectorAll("[data-event-card] span")].filter(
        (s) => s.textContent === "RSVPs closed",
      );
    }

    it("invites a reply by the date while the deadline is ahead", async () => {
      const { getByRole } = await claimWithDeadline({
        date: "2999-09-01",
        timezone: "Australia/Sydney",
        closesAt: "2999-09-01T13:59:59.999Z",
        closed: false,
      });

      expect(document.getElementById("rsvp-deadline-notice")?.textContent).toBe(
        "Kindly respond by Sunday 1 September 2999.",
      );
      expect((getByRole("button", { name: "RSVP given" }) as HTMLButtonElement).disabled).toBe(
        false,
      );
      expect(closedBadges()).toEqual([]);
    });

    it("states the date in the claim panel too, where the guest lands", async () => {
      await claimWithDeadline({
        date: "2999-09-01",
        timezone: "Australia/Sydney",
        closesAt: "2999-09-01T13:59:59.999Z",
        closed: false,
      });

      const panel = deadlineCopies().find((p) => p.id !== "rsvp-deadline-notice");
      expect(panel?.textContent).toBe("RSVP by Sunday 1 September 2999");
      expect(panel?.textContent).not.toBe(
        document.getElementById("rsvp-deadline-notice")?.textContent,
      );
    });

    it("lets exactly one of the two copies announce, and hides neither", async () => {
      await claimWithDeadline({
        date: "2999-09-01",
        timezone: "Australia/Sydney",
        closesAt: "2999-09-01T13:59:59.999Z",
        closed: false,
      });

      const copies = deadlineCopies();
      expect(copies.length).toBe(2);
      const live = copies.filter((p) => p.getAttribute("role") === "status");
      expect(live.length).toBe(1);
      expect(live[0]!.id).toBe("rsvp-deadline-notice");
      expect(copies.every((p) => p.getAttribute("aria-hidden") === null)).toBe(true);
    });

    it("boxes the notice and says so in words once the final week starts", async () => {
      await claimWithDeadline(soonDeadline());

      const notice = document.getElementById("rsvp-deadline-notice")!;
      expect(notice.textContent).toMatch(/^RSVPs close soon — kindly respond by /);
      const classes = notice.className.split(/\s+/);
      expect(classes).toContain("border");
      expect(classes).toContain("border-gold/40");
      expect(classes).toContain("text-gold-ink");

      const panel = deadlineCopies().find((p) => p.id !== "rsvp-deadline-notice");
      expect(panel?.textContent).toMatch(/ — closing soon$/);
      expect(panel?.className.split(/\s+/)).toContain("border-gold/40");

      expect(document.querySelector("[aria-disabled='true']")).toBeNull();
      expect(closedBadges()).toEqual([]);
    });

    it("sits directly on top of the event cards, not in the centred header", async () => {
      await claimWithDeadline({
        date: "2999-09-01",
        timezone: "Australia/Sydney",
        closesAt: "2999-09-01T13:59:59.999Z",
        closed: false,
      });

      const notice = document.getElementById("rsvp-deadline-notice")!;
      expect(notice.nextElementSibling?.querySelector("[data-event-card]")).not.toBeNull();
      expect(notice.className).toContain("text-center");
      expect(notice.className).not.toContain("text-left");
    });

    it("paints the open notice in the prose gold, not the metal (WCAG 1.4.3)", async () => {
      await claimWithDeadline({
        date: "2999-09-01",
        timezone: "Australia/Sydney",
        closesAt: "2999-09-01T13:59:59.999Z",
        closed: false,
      });

      const classes = document.getElementById("rsvp-deadline-notice")!.className.split(/\s+/);
      expect(classes).toContain("text-gold-ink");
      expect(classes).not.toContain("text-gold");
      expect(classes.filter((c) => c.startsWith("bg-"))).toEqual([]);
    });

    it("keeps an answered event's reply viewable and states the date once the deadline has passed", async () => {
      const { getByRole, container } = await claimWithDeadline({
        date: "2020-09-01",
        timezone: "Australia/Sydney",
        closesAt: "2020-09-01T13:59:59.999Z",
        closed: true,
      });

      const given = getByRole("button", { name: "RSVP given" }) as HTMLButtonElement;
      expect(respondButtonFor(container, "Mehndi")).toBe(given);
      expect(given.hasAttribute("aria-disabled")).toBe(false);
      expect(given.getAttribute("aria-describedby")).toBe("rsvp-deadline-notice");
      expect(closedBadges().length).toBe(1);
      fireEvent.click(given);
      await waitFor(() => expect(capturedProps.value?.panel).toBe("rsvp"));
      expect(capturedProps.value!.closed).toBe(true);
      const notice = document.getElementById("rsvp-deadline-notice")!;
      expect(notice.textContent).toBe("RSVPs closed on Tuesday 1 September 2020.");
      const classes = notice.className.split(/\s+/);
      expect(classes).toContain("border-border");
      expect(classes).toContain("text-text-muted");
      expect(classes).not.toContain("border-gold/40");
      expect(deadlineCopies().find((p) => p.id !== "rsvp-deadline-notice")?.textContent).toBe(
        "RSVPs closed on Tuesday 1 September 2020",
      );
    });

    it("drops the answer button from an event nobody answered once the deadline has passed", async () => {
      const { container } = await claimWithDeadline(
        {
          date: "2020-09-01",
          timezone: "Australia/Sydney",
          closesAt: "2020-09-01T13:59:59.999Z",
          closed: true,
        },
        { rsvps: [], householdReplied: false },
      );

      const card = container.querySelector("[data-event-card]")!;
      expect([...card.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
        "Event details",
      ]);
      expect(closedBadges().length).toBe(1);
    });

    it("renders no notice, no badge and no lock when the wedding has no deadline", async () => {
      const { queryByText, getByRole } = await claimWithDeadline(null);

      expect(queryByText(/Kindly respond by/)).toBeNull();
      expect(queryByText(/RSVPs closed/)).toBeNull();
      expect(closedBadges()).toEqual([]);
      expect((getByRole("button", { name: "RSVP given" }) as HTMLButtonElement).disabled).toBe(
        false,
      );
    });

    it("threads the closed state and the deadline day into the RSVP sheet", async () => {
      const { getByText } = await claimWithDeadline({
        date: "2999-09-01",
        timezone: "Australia/Sydney",
        closesAt: "2999-09-01T13:59:59.999Z",
        closed: false,
      });

      fireEvent.click(getByText("RSVP given"));
      await waitFor(() => expect(capturedProps.value).not.toBeNull());
      expect(capturedProps.value!.closed).toBe(false);
      expect(capturedProps.value!.closedOn).toBe("Sunday 1 September 2999");
    });

    it("opens the sheet on the details after the deadline, told that RSVPs have closed", async () => {
      const { container } = await claimWithDeadline({
        date: "2020-09-01",
        timezone: "Australia/Sydney",
        closesAt: "2020-09-01T13:59:59.999Z",
        closed: true,
      });

      fireEvent.click(detailsButtonFor(container, "Mehndi"));
      await waitFor(() => expect(capturedProps.value?.panel).toBe("details"));
      expect(capturedProps.value!.closed).toBe(true);
      expect(capturedProps.value!.replied).toBe(true);
      expect(capturedProps.value!.closedOn).toBe("Tuesday 1 September 2020");
    });
  });

  describe("session restore", () => {
    beforeEach(() => {
      noteClaimed();
    });

    afterEach(() => {
      document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    });

    it("re-opens the invite from an existing session, with no code entry", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ theme: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", withSession(claim, fetchMock as unknown as typeof fetch));

      const { getByText } = render(() => (
        <InvitePage apiUrl="https://api.test" slug="anita-and-ben" />
      ));

      await waitFor(() => expect(getByText("Mehndi")).toBeTruthy(), { timeout: 2000 });
      expect(getByText("Welcome back to your invite, Priya")).toBeTruthy();
      expect((getByText("Enter your code").parentElement as HTMLElement).style.display).toBe(
        "none",
      );
    });

    it("does NOT start the restored events section at opacity-0 — nothing would reveal it", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ theme: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", withSession(claim, fetchMock as unknown as typeof fetch));

      const { getByText, container } = render(() => (
        <InvitePage apiUrl="https://api.test" slug="anita-and-ben" />
      ));
      await waitFor(() => expect(getByText("Mehndi")).toBeTruthy(), { timeout: 2000 });

      const section = container.querySelector("[data-event-card]")!.closest("section")!;
      expect(section.classList.contains("opacity-0")).toBe(false);
    });

    it("skips the unlock choreography on a restore — there is no unlock to perform", async () => {
      const { unlockRevealSequence } =
        await import("../../../src/frames/classic/UnlockReveal.motion");
      vi.mocked(unlockRevealSequence).mockClear();
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ theme: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", withSession(claim, fetchMock as unknown as typeof fetch));

      const { getByText } = render(() => (
        <InvitePage apiUrl="https://api.test" slug="anita-and-ben" />
      ));
      await waitFor(() => expect(getByText("Mehndi")).toBeTruthy(), { timeout: 2000 });

      expect(unlockRevealSequence).not.toHaveBeenCalled();
    });

    it("leaves the code form standing when there is no session (401)", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ theme: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", noSession(fetchMock as unknown as typeof fetch));

      const { getByPlaceholderText, queryByText } = render(() => (
        <InvitePage apiUrl="https://api.test" slug="anita-and-ben" />
      ));

      await waitFor(() => expect(getByPlaceholderText(/PATEL-JOY/)).toBeTruthy());
      expect(queryByText("Mehndi")).toBeNull();
    });
  });

  describe("form/welcome swap", () => {
    async function claimWith(
      sequence: (
        welcomeEl: HTMLElement,
        eventsSection: HTMLElement,
        hooks?: RevealHooks,
      ) => Promise<void> | void,
    ) {
      const { unlockRevealSequence } =
        await import("../../../src/frames/classic/UnlockReveal.motion");
      vi.mocked(unlockRevealSequence).mockImplementation(async (...args) => {
        await sequence(...args);
      });
      vi.stubGlobal(
        "fetch",
        noSession(
          vi.fn().mockResolvedValue(
            new Response(JSON.stringify(claim), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          ),
        ),
      );
      const screen = render(() => <InvitePage apiUrl="https://api.test" />);
      fireEvent.input(screen.getByPlaceholderText(/PATEL-JOY/), {
        target: { value: "SHARMA-JOY-RK97" },
      });
      fireEvent.click(screen.getByText("Open invitation"));
      return screen;
    }

    const formPanel = (screen: { getByText: (t: string) => HTMLElement }) =>
      screen.getByText("Enter your code").parentElement as HTMLElement;

    it("hides the form when the sequence reports it closed", async () => {
      const { getByText } = await claimWith(async (_w, _e, hooks) => {
        hooks?.onFormHidden?.();
      });
      await waitFor(() => expect(formPanel({ getByText }).style.display).toBe("none"));
    });

    it("keeps the form up until that moment — the welcome must not show before its rise", async () => {
      let release: (() => void) | undefined;
      const { getByText } = await claimWith(
        () => new Promise<void>((resolve) => (release = resolve)),
      );
      await waitFor(() => expect(release).toBeDefined());
      expect(formPanel({ getByText }).style.display).toBe("");
      release!();
      await waitFor(() => expect(formPanel({ getByText }).style.display).toBe("none"));
    });

    it("hides the form when REPORTED, not merely when the sequence ends", async () => {
      let release: (() => void) | undefined;
      const { getByText } = await claimWith((_w, _e, hooks) => {
        hooks?.onFormHidden?.();
        return new Promise<void>((resolve) => (release = resolve));
      });
      await waitFor(() => expect(formPanel({ getByText }).style.display).toBe("none"));
      expect(release).toBeDefined();
      release!();
    });

    it("still completes the swap when the sequence throws", async () => {
      const { getByText, queryByText } = await claimWith(() => {
        throw new Error("chunk failed");
      });
      await waitFor(() => expect(formPanel({ getByText }).style.display).toBe("none"));
      expect(queryByText("Welcome back to your invite, Priya")).toBeTruthy();
    });

    it("still completes the swap when the sequence never reports", async () => {
      const { getByText } = await claimWith(() => Promise.resolve());
      await waitFor(() => expect(formPanel({ getByText }).style.display).toBe("none"));
    });
  });

  describe("recorded-reply confirmation wiring", () => {
    beforeEach(() => noteClaimed());
    afterEach(() => {
      document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    });

    it("shows the permanent tick from data alone, with no sheet ever opened", async () => {
      vi.stubGlobal(
        "fetch",
        withSession(
          claimTwoEvents,
          vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ theme: null }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          ) as unknown as typeof fetch,
        ),
      );
      const { container } = render(() => (
        <InvitePage apiUrl="https://api.test" slug="anita-and-ben" />
      ));
      await waitFor(() => expect(container.querySelector("[data-event-card]")).toBeTruthy());

      expect(respondButtonFor(container, "Mehndi").querySelector("svg")).toBeTruthy();
      expect(respondButtonFor(container, "Reception").querySelector("svg")).toBeNull();
    });

    it("plays EventCard's confirmation from the sheet's onConfirmed, and resets so a later edit celebrates again", async () => {
      vi.useFakeTimers();
      try {
        vi.stubGlobal(
          "fetch",
          withSession(
            claimTwoEvents,
            vi.fn().mockResolvedValue(
              new Response(JSON.stringify({ theme: null }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              }),
            ) as unknown as typeof fetch,
          ),
        );
        const { container } = render(() => (
          <InvitePage apiUrl="https://api.test" slug="anita-and-ben" />
        ));
        await vi.advanceTimersByTimeAsync(0);

        const respond = respondButtonFor(container, "Reception");
        expect(respond.querySelector("svg")).toBeNull();
        fireEvent.click(respond);
        await vi.advanceTimersByTimeAsync(0);

        expect(capturedProps.value).not.toBeNull();
        expect((capturedProps.value!.event as { id: string }).id).toBe("event-2");

        saveLands([
          ...claimTwoEvents.rsvps,
          {
            guestId: "guest-1",
            eventId: "event-2",
            status: "attending",
            dietary: "",
            dietaryPresets: [],
            consentCurrent: false,
          },
        ]);

        const confirmAndClose = () => {
          (capturedProps.value!.onConfirmed as () => void)();
          (capturedProps.value!.onClose as () => void)();
          flush();
        };
        confirmAndClose();
        expect(container.querySelector("[data-testid='rsvp-sheet-stub']")).toBeNull();

        let fill = respond.querySelector("span[aria-hidden='true']") as HTMLElement;
        expect(fill.className).toContain("scale-x-100");
        let path = respond.querySelector("svg path") as SVGPathElement;
        expect(path.getAttribute("class")).toContain("animate-tick-draw");

        await vi.advanceTimersByTimeAsync(TOTAL_DURATION_MS);
        path = respond.querySelector("svg path") as SVGPathElement;
        expect(path).toBeTruthy();
        expect(path.hasAttribute("stroke-dasharray")).toBe(false);
        fill = respond.querySelector("span[aria-hidden='true']") as HTMLElement;
        expect(fill.className).toContain("scale-x-100");

        fireEvent.click(respond);
        await vi.advanceTimersByTimeAsync(0);
        confirmAndClose();

        const redrawn = respond.querySelector("svg path") as SVGPathElement;
        expect(redrawn.getAttribute("stroke-dasharray")).toBe("20");
        expect(redrawn.getAttribute("class")).toContain("animate-tick-draw");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("save-confirmation plumbing", () => {
    it("mounts the Toaster at the page root, outside the events section, and in preview too", async () => {
      vi.stubGlobal(
        "fetch",
        noSession(
          vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ ...claim, preview: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          ),
        ),
      );
      window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

      const { container, getByTestId } = render(() => <InvitePage apiUrl="https://api.test" />);
      await waitFor(() => expect(getByTestId("toaster-stub")).toBeTruthy());

      const toaster = getByTestId("toaster-stub");
      expect(toaster.closest("section")).toBeNull();
      expect(container.querySelector("section [data-testid='toaster-stub']")).toBeNull();
    });

    it("holds the Respond mark back until the sheet closes, then puts it up", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ...claim, rsvps: [], householdReplied: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", noSession(fetchMock));
      window.history.replaceState(null, "", "/?code=HOST-ABCDEF0123456789ABCDEF01");

      const { container } = render(() => <InvitePage apiUrl="https://api.test" />);
      await waitFor(() => expect(container.querySelector("[data-event-card]")).toBeTruthy());

      const respond = respondButtonFor(container, "Mehndi");
      expect(respond.hasAttribute("data-rsvp-confirmed")).toBe(false);

      fireEvent.click(respond);
      await waitFor(() => expect(capturedProps.value).toBeTruthy());

      const recorded: RsvpSummary[] = [
        {
          guestId: "guest-1",
          eventId: "event-1",
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          consentCurrent: false,
        },
      ];
      saveLands(recorded);
      expect(respondButtonFor(container, "Mehndi").hasAttribute("data-rsvp-confirmed")).toBe(false);

      (capturedProps.value!.onClose as () => void)();
      await waitFor(() =>
        expect(respondButtonFor(container, "Mehndi").getAttribute("data-rsvp-confirmed")).toBe(
          "true",
        ),
      );
    });
  });
});
