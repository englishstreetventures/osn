import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import { buttonClass } from "@cire/ui/button";

import GettingStarted from "../../src/components/GettingStarted";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { inviteAccessor } from "../../src/lib/invite-store";
import { authFetchMock, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockSnapshot(opts: { events: unknown[]; guests: unknown[]; invite: unknown }) {
  authFetchMock.mockImplementation((url: string) => {
    if (url.endsWith("/events")) return Promise.resolve(json(opts.events));
    if (url.endsWith("/guests")) return Promise.resolve(json(opts.guests));
    if (url.endsWith("/invite")) return Promise.resolve(json(opts.invite));
    return Promise.resolve(json({}, 404));
  });
}

const EMPTY_INVITE = {
  hero: { title: null, subtitle: null, imageUrl: null },
  story: { heading: null, body: null, imageUrl: null },
};

function stepButtons() {
  return screen.getAllByRole("button").filter((b) => b.hasAttribute("data-complete"));
}

describe("GettingStarted", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    __resetEventsCache();
    __resetGuestsCache();
    localStorage.clear();
  });

  it("shows 0/4 and all steps incomplete for a brand-new wedding", async () => {
    mockSnapshot({ events: [], guests: [], invite: EMPTY_INVITE });
    render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);

    await waitFor(() => expect(screen.getByText("0 / 4 done")).toBeTruthy());
    const steps = stepButtons();
    expect(steps).toHaveLength(4);
    expect(steps.every((b) => b.getAttribute("data-complete") === "false")).toBe(true);
  });

  it("marks events + guests complete once they exist", async () => {
    mockSnapshot({
      events: [{ id: "e1" }],
      guests: [
        { familyId: "f1", codeSharedAt: 123 },
        { familyId: "f1", codeSharedAt: null },
      ],
      invite: EMPTY_INVITE,
    });
    render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);

    await waitFor(() => expect(screen.getByText("3 / 4 done")).toBeTruthy());
  });

  it("counts the invite as customised when a hero title is set", async () => {
    mockSnapshot({
      events: [{ id: "e1" }],
      guests: [{ familyId: "f1", codeSharedAt: 1 }],
      invite: {
        hero: { title: "R & V", subtitle: null, imageUrl: null },
        story: { heading: null, body: null, imageUrl: null },
      },
    });
    render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);

    await waitFor(() => expect(screen.getByText("4 / 4 done")).toBeTruthy());
    expect(screen.getByText(/Everything's ready/i)).toBeTruthy();
  });

  const FAILED = "Couldn't load your getting-started steps. Refresh to try again.";

  it("says it could not load the steps, and draws no checklist, when the snapshot read fails", async () => {
    authFetchMock.mockImplementation(() => Promise.reject(new Error("network down")));
    render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);

    expect((await screen.findByRole("alert")).textContent).toContain(FAILED);
    expect(screen.queryByText(/\/ 4 done/)).toBeNull();
  });

  function refuseInvite(status: number) {
    mockSnapshot({ events: [{ id: "e1" }], guests: [], invite: EMPTY_INVITE });
    const routed = authFetchMock.getMockImplementation()!;
    authFetchMock.mockImplementation((url: string) =>
      url.endsWith("/invite") ? Promise.resolve(json({ error: "refused" }, status)) : routed(url),
    );
  }

  it.each([200, 500])(
    "is marked busy, and says nothing, until its reads settle: %s",
    async (status) => {
      mockSnapshot({ events: [], guests: [], invite: EMPTY_INVITE });
      let answer!: (res: Response) => void;
      const reading = new Promise<Response>((resolve) => {
        answer = resolve;
      });
      const rest = authFetchMock.getMockImplementation()!;
      authFetchMock.mockImplementation((url: string) =>
        url.endsWith("/invite") ? reading : rest(url),
      );
      const { container } = render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);
      const busy = container.querySelector<HTMLElement>('[aria-busy="true"]');
      expect(busy?.hidden).toBe(true);
      expect(container.textContent).toBe("");
      answer(json(EMPTY_INVITE, status));
      await waitFor(() => expect(container.textContent).not.toBe(""));
      expect(container.querySelector("[aria-busy]")).toBeNull();
    },
  );

  it("sends a signed-out organiser to sign in, and caches no invite", async () => {
    refuseInvite(401);
    const { container } = render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);

    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(inviteAccessor("wed_1")()).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("caches no invite from a read the API refused, and says the steps could not load", async () => {
    refuseInvite(403);
    render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);

    expect((await screen.findByRole("alert")).textContent).toContain(FAILED);
    expect(inviteAccessor("wed_1")()).toBeNull();
    expect(screen.queryByText(/\/ 4 done/)).toBeNull();
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("jumps to the matching tab when a step is clicked", async () => {
    mockSnapshot({ events: [], guests: [], invite: EMPTY_INVITE });
    const onJump = vi.fn();
    render(() => <GettingStarted weddingId="wed_1" onJump={onJump} />);

    await waitFor(() => expect(screen.getByText("0 / 4 done")).toBeTruthy());
    fireEvent.click(screen.getByText("Add your events"));
    expect(onJump).toHaveBeenCalledWith("events");
  });

  it("dismisses to a 'Show getting started' affordance and restores", async () => {
    mockSnapshot({ events: [], guests: [], invite: EMPTY_INVITE });
    render(() => <GettingStarted weddingId="wed_1" onJump={() => {}} />);

    await waitFor(() => expect(screen.getByText("0 / 4 done")).toBeTruthy());

    const dismiss = screen.getByRole("button", { name: /Dismiss getting started/i });
    expect(dismiss.className).toContain(buttonClass({ variant: "bar", size: "icon" }));
    fireEvent.click(dismiss);
    expect(screen.queryByText("0 / 4 done")).toBeNull();
    expect(screen.getByRole("button", { name: /Show getting started/i })).toBeTruthy();
    expect(localStorage.getItem("cire:getting-started-dismissed:wed_1")).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: /Show getting started/i }));
    expect(screen.getByText("0 / 4 done")).toBeTruthy();
    expect(localStorage.getItem("cire:getting-started-dismissed:wed_1")).toBeNull();
  });

  it("stays dismissed across a reload when localStorage already has the flag", async () => {
    localStorage.setItem("cire:getting-started-dismissed:wed_9", "1");
    mockSnapshot({ events: [], guests: [], invite: EMPTY_INVITE });
    render(() => <GettingStarted weddingId="wed_9" onJump={() => {}} />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Show getting started/i })).toBeTruthy(),
    );
    expect(screen.queryByText("0 / 4 done")).toBeNull();
  });

  it("keeps dismissal per-wedding (dismissing one leaves another visible)", async () => {
    localStorage.setItem("cire:getting-started-dismissed:wed_a", "1");
    mockSnapshot({ events: [], guests: [], invite: EMPTY_INVITE });
    render(() => <GettingStarted weddingId="wed_b" onJump={() => {}} />);

    await waitFor(() => expect(screen.getByText("0 / 4 done")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /Show getting started/i })).toBeNull();
  });
});
