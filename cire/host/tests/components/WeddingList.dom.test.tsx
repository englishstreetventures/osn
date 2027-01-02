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

import WeddingList from "../../src/components/WeddingList";
import type { DeletedWeddingSummary, WeddingSummary } from "../../src/lib/wedding-summary";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const ONE: WeddingSummary[] = [
  {
    id: "wed_a",
    slug: "alice-bob",
    displayName: "Alice & Bob",
    role: "owner",
    tier: "ivory",
    entitlements: [],
    guestCap: 100,
  },
];
const MANY: WeddingSummary[] = [
  ...ONE,
  {
    id: "wed_c",
    slug: "cara-dan",
    displayName: "Cara & Dan",
    role: "editor",
    tier: "ivory",
    entitlements: [],
    guestCap: 100,
  },
];

describe("WeddingList", () => {
  afterEach(() => cleanup());

  it("shows the empty state, whose button plans the first wedding", () => {
    const onPlan = vi.fn();
    render(() => <WeddingList weddings={[]} onSelect={vi.fn()} onPlan={onPlan} />);
    expect(screen.getByText(/don't host any weddings yet/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Plan another wedding" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Plan your wedding" }));
    expect(onPlan).toHaveBeenCalledTimes(1);
  });

  it("lists a single wedding and opens it on click", () => {
    const onSelect = vi.fn();
    render(() => <WeddingList weddings={ONE} onSelect={onSelect} onPlan={vi.fn()} />);
    expect(screen.getByText("Alice & Bob")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Alice & Bob/i }));
    expect(onSelect).toHaveBeenCalledWith(ONE[0]);
  });

  it("lists many weddings, each selectable", () => {
    const onSelect = vi.fn();
    render(() => <WeddingList weddings={MANY} onSelect={onSelect} onPlan={vi.fn()} />);
    expect(screen.getByText("Alice & Bob")).toBeTruthy();
    expect(screen.getByText("Cara & Dan")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Cara & Dan/i }));
    expect(onSelect).toHaveBeenCalledWith(MANY[1]);
  });

  it("plans another wedding from the tile beside the ones there are", () => {
    const onPlan = vi.fn();
    render(() => <WeddingList weddings={ONE} onSelect={vi.fn()} onPlan={onPlan} />);
    expect(screen.queryByRole("button", { name: "Plan your wedding" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Plan another wedding" }));
    expect(onPlan).toHaveBeenCalledTimes(1);
  });
});

describe("WeddingList — recently deleted", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
  });

  const GONE: DeletedWeddingSummary[] = [
    {
      id: "wed_gone",
      slug: "gone-1a2b3c",
      displayName: "Gone & Back",
      deletedAt: "2026-10-01T12:00:00.000Z",
      restoreUntil: "2026-10-08T12:00:00.000Z",
    },
  ];

  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  it("is not shown when nothing is restorable", () => {
    render(() => <WeddingList weddings={ONE} onSelect={vi.fn()} onPlan={vi.fn()} />);
    expect(screen.queryByText(/Recently deleted/i)).toBeNull();
  });

  it("lists each restorable wedding with its last day", () => {
    render(() => <WeddingList weddings={ONE} deleted={GONE} onSelect={vi.fn()} onPlan={vi.fn()} />);
    expect(screen.getByText(/Recently deleted/i)).toBeTruthy();
    expect(screen.getByText("Gone & Back")).toBeTruthy();
    expect(screen.getByText(/restore it until 8 October 2026/i)).toBeTruthy();
  });

  it("restores a wedding and reports it", async () => {
    authFetchMock.mockResolvedValueOnce(respond({ restored: true, weddingId: "wed_gone" }));
    const onRestored = vi.fn();
    render(() => (
      <WeddingList
        weddings={ONE}
        deleted={GONE}
        onSelect={vi.fn()}
        onPlan={vi.fn()}
        onRestored={onRestored}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("wed_gone"));
    const [url, init] = authFetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.test/api/organiser/weddings/wed_gone/restore");
    expect(init.method).toBe("POST");
  });

  it("says when it is too late, and drops the wedding", async () => {
    authFetchMock.mockResolvedValueOnce(respond({ error: "restore_window_passed" }, 409));
    const onRestoreExpired = vi.fn();
    render(() => (
      <WeddingList
        weddings={ONE}
        deleted={GONE}
        onSelect={vi.fn()}
        onPlan={vi.fn()}
        onRestoreExpired={onRestoreExpired}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByText(/too late to restore/i)).toBeTruthy();
    expect(onRestoreExpired).toHaveBeenCalledWith("wed_gone");
  });
});
