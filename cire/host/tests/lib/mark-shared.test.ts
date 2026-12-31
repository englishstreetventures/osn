import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import {
  __resetGuestsCache,
  ensureGuestsLoaded,
  guestsAccessor,
  hasCachedGuests,
  invalidateGuests,
  type OrganiserGuestRow,
  setCachedGuests,
} from "../../src/lib/guests-store";
import {
  __resetHouseholdsCache,
  ensureHouseholdsLoaded,
  hasCachedHouseholds,
  householdsAccessor,
  invalidateHouseholds,
  type OrganiserHouseholdRow,
} from "../../src/lib/households-store";
import { markHouseholdShared } from "../../src/lib/mark-shared";

const URL = "https://api.test/api/organiser/weddings/wed_1/families/fam_a/mark-shared";
const FAMILY = { familyId: "fam_a", publicId: "CODE-A" };

function row(over: Partial<OrganiserGuestRow>): OrganiserGuestRow {
  return {
    guestId: "g",
    familyId: "fam_a",
    publicId: "CODE-A",
    familyName: "Sharma",
    firstName: "Ada",
    lastName: "Sharma",
    nickname: null,
    events: [],
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
    ...over,
  };
}

const ROWS = [
  row({ guestId: "g1" }),
  row({ guestId: "g2", firstName: "Guest", plusOneOf: "g1" }),
  row({ guestId: "g3", familyId: "fam_b", publicId: "CODE-B", familyName: "Jones" }),
];

function answer(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("markHouseholdShared", () => {
  afterEach(() => {
    __resetGuestsCache();
    __resetHouseholdsCache();
  });

  it("POSTs the household's mark-shared route and reports success", async () => {
    const authFetch = vi.fn(async () => answer({ familyId: "fam_a", codeSharedAt: 5 }));

    await expect(markHouseholdShared(authFetch, "wed_1", FAMILY)).resolves.toBe("marked");
    expect(authFetch).toHaveBeenCalledWith(URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ publicId: "CODE-A" }),
    });
  });

  it("reports failure on a refused answer, and touches no cache", async () => {
    await ensureGuestsLoaded("wed_1", async () => ROWS);
    const authFetch = vi.fn(async () => answer({ error: "forbidden" }, 403));

    await expect(markHouseholdShared(authFetch, "wed_1", FAMILY)).resolves.toBe("failed");
    expect(guestsAccessor("wed_1")()).toBe(ROWS);
    expect(hasCachedGuests("wed_1")).toBe(true);
  });

  it("marks both cached lists stale when the household has another code by now", async () => {
    await ensureGuestsLoaded("wed_1", async () => ROWS);
    await ensureHouseholdsLoaded("wed_1", async () => []);
    const authFetch = vi.fn(async () => answer({ error: "code_changed" }, 409));

    await expect(markHouseholdShared(authFetch, "wed_1", FAMILY)).resolves.toBe("code_changed");
    expect(hasCachedGuests("wed_1")).toBe(false);
    expect(hasCachedHouseholds("wed_1")).toBe(false);
  });

  it("never throws: a network failure reports failure", async () => {
    const authFetch = vi.fn(async () => {
      throw new TypeError("network down");
    });

    await expect(markHouseholdShared(authFetch, "wed_1", FAMILY)).resolves.toBe("failed");
  });

  it("stamps the server's time on every row of the household in a fresh list", async () => {
    await ensureGuestsLoaded("wed_1", async () => ROWS);
    const authFetch = vi.fn(async () => answer({ familyId: "fam_a", codeSharedAt: 5 }));

    await markHouseholdShared(authFetch, "wed_1", FAMILY);

    const rows = guestsAccessor("wed_1")()!;
    expect(rows.map((r) => [r.guestId, r.codeSharedAt])).toEqual([
      ["g1", 5],
      ["g2", 5],
      ["g3", null],
    ]);
    expect(rows[2]).toBe(ROWS[2]);
    expect(hasCachedGuests("wed_1")).toBe(true);
  });

  it("reads the list after the POST answers, so a write made meanwhile survives", async () => {
    await ensureGuestsLoaded("wed_1", async () => ROWS);
    let settle: (res: Response) => void = () => {};
    const authFetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          settle = resolve;
        }),
    );

    const marking = markHouseholdShared(authFetch, "wed_1", FAMILY);
    setCachedGuests(
      "wed_1",
      ROWS.map((r) => (r.guestId === "g3" ? { ...r, plusOneAllowed: true } : r)),
    );
    settle(answer({ familyId: "fam_a", codeSharedAt: 5 }));
    await marking;

    const rows = guestsAccessor("wed_1")()!;
    expect(rows.find((r) => r.guestId === "g3")!.plusOneAllowed).toBe(true);
    expect(rows.find((r) => r.guestId === "g1")!.codeSharedAt).toBe(5);
  });

  it("leaves a cold list cold, and makes the next load ask the server", async () => {
    const authFetch = vi.fn(async () => answer({ familyId: "fam_a", codeSharedAt: 5 }));

    await expect(markHouseholdShared(authFetch, "wed_1", FAMILY)).resolves.toBe("marked");

    expect(guestsAccessor("wed_1")()).toBeNull();
    const fetcher = vi.fn(async () => ROWS);
    await ensureGuestsLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not write into a stale list, and keeps it stale for its refetch", async () => {
    await ensureGuestsLoaded("wed_1", async () => ROWS);
    invalidateGuests("wed_1");
    const authFetch = vi.fn(async () => answer({ familyId: "fam_a", codeSharedAt: 5 }));

    await expect(markHouseholdShared(authFetch, "wed_1", FAMILY)).resolves.toBe("marked");

    expect(guestsAccessor("wed_1")()).toBe(ROWS);
    expect(hasCachedGuests("wed_1")).toBe(false);
  });

  it("accepts an answer without a time, and still marks the household", async () => {
    await ensureGuestsLoaded("wed_1", async () => ROWS);
    const authFetch = vi.fn(async () => new Response(null, { status: 204 }));

    await expect(markHouseholdShared(authFetch, "wed_1", FAMILY)).resolves.toBe("marked");
    expect(hasCachedGuests("wed_1")).toBe(false);
  });

  const household = (familyId: string, publicId: string): OrganiserHouseholdRow => ({
    familyId,
    publicId,
    familyName: familyId,
    guestCount: 1,
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  });
  const sentAt = () => householdsAccessor("wed_1")()?.map((h) => h.codeSharedAt);
  const marked = vi.fn(async () => answer({ familyId: "fam_a", codeSharedAt: 5 }));

  it("stamps the server's time on the household in a fresh households list", async () => {
    await ensureHouseholdsLoaded("wed_1", async () => [
      household("fam_a", "CODE-A"),
      household("fam_b", "CODE-B"),
    ]);
    await markHouseholdShared(marked, "wed_1", FAMILY);
    expect(sentAt()).toEqual([5, null]);
    expect(hasCachedHouseholds("wed_1")).toBe(true);
  });

  it("does not call a household's newer code sent", async () => {
    await ensureHouseholdsLoaded("wed_1", async () => [household("fam_a", "CODE-NEW")]);
    await markHouseholdShared(marked, "wed_1", FAMILY);
    expect(sentAt()).toEqual([null]);
  });

  it("leaves a cold or stale households list to its next read", async () => {
    await markHouseholdShared(marked, "wed_1", FAMILY);
    expect(sentAt()).toBeUndefined();

    await ensureHouseholdsLoaded("wed_1", async () => [household("fam_a", "CODE-A")]);
    invalidateHouseholds("wed_1");
    await markHouseholdShared(marked, "wed_1", FAMILY);
    expect(sentAt()).toEqual([null]);
    expect(hasCachedHouseholds("wed_1")).toBe(false);
  });

  it("marks the households stale when the answer carries no time", async () => {
    await ensureHouseholdsLoaded("wed_1", async () => [household("fam_a", "CODE-A")]);
    await markHouseholdShared(async () => new Response(null, { status: 204 }), "wed_1", FAMILY);
    expect(hasCachedHouseholds("wed_1")).toBe(false);
  });

  it.each([
    ["the copied code, not sent", household("fam_a", "CODE-A"), 5],
    ["the copied code, sent later", { ...household("fam_a", "CODE-A"), codeSharedAt: 9 }, 9],
    ["a newer code", household("fam_a", "CODE-NEW"), null],
  ])("keeps a mark for a read that is out, which brings %s", async (_brings, brought, sent) => {
    let answerRead!: (rows: OrganiserHouseholdRow[]) => void;
    const read = ensureHouseholdsLoaded(
      "wed_1",
      () => new Promise((resolve) => (answerRead = resolve)),
    );
    await markHouseholdShared(marked, "wed_1", FAMILY);
    answerRead([brought]);
    await expect(read).resolves.toBe(true);
    expect(sentAt()).toEqual([sent]);
  });
});
