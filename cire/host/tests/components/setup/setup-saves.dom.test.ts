import { afterEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  redirectToLogin: redirect,
}));

import {
  complete,
  createWedding,
  reach,
  readAnswers,
  saveAnswers,
} from "../../../src/components/setup/setup-saves";
import {
  __resetBudgetCache,
  budgetAccessor,
  ensureBudget,
  setCachedBudget,
} from "../../../src/lib/budget-store";
import {
  __resetRegistryCache,
  ensureRegistryLoaded,
  hasCachedRegistry,
  type RegistrySnapshot,
  setCachedRegistry,
} from "../../../src/lib/registry-store";
import { settingsAccessor } from "../../../src/lib/settings-store";
import {
  __resetTasksCache,
  ensureTasks,
  hasCachedTasks,
  setCachedTasks,
  type TaskRow,
  tasksAccessor,
} from "../../../src/lib/tasks-store";
import { FakeApi, held, inSetup, json, profile, wedding } from "../../test-support/setup-api";

class AuthExpiredError extends Error {
  readonly _tag = "AuthExpiredError";
}

const NOT_SAVED = "That was not saved. Check your connection and try again.";
const refused = { ok: false, message: NOT_SAVED };
const drop = () => {
  throw new TypeError("Failed to fetch");
};

afterEach(() => {
  redirect.mockReset();
  __resetBudgetCache();
  __resetRegistryCache();
  __resetTasksCache();
});

const CALLS: [string, (api: FakeApi) => Promise<{ ok: boolean }>][] = [
  ["createWedding", (api) => createWedding(api.fetch, "Mia & Sam")],
  ["saveAnswers", (api) => saveAnswers(api.fetch, "wed_a", { country: "GB" })],
  ["reach", (api) => reach(api.fetch, "wed_a", "month")],
  ["complete", (api) => complete(api.fetch, "wed_a")],
];

describe.each(CALLS)("%s", (_name, call) => {
  const open = () => new FakeApi({ weddings: [inSetup("country")] });

  it("sends a signed-out person to sign in on a 401", async () => {
    const api = open();
    api.next("POST", /./, () => json({}, 401));
    api.next("PUT", /./, () => json({}, 401));
    expect((await call(api)).ok).toBe(false);
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it("sends a signed-out person to sign in when the session has expired", async () => {
    const api = open();
    const expired = () => {
      throw new AuthExpiredError("expired");
    };
    api.next("POST", /./, expired);
    api.next("PUT", /./, expired);
    expect((await call(api)).ok).toBe(false);
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it("says a request that never arrived was not saved, and stays signed in", async () => {
    const api = open();
    api.next("POST", /./, drop);
    api.next("PUT", /./, drop);
    expect(await call(api)).toMatchObject(refused);
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("createWedding", () => {
  it("posts the name alone, and opens the partner page for an API that names no step", async () => {
    const api = new FakeApi({});
    api.next("POST", /^\/weddings$/, () => json({ wedding: wedding({ id: "wed_old" }) }, 201));
    expect(await createWedding(api.fetch, "Mia & Sam")).toMatchObject({
      ok: true,
      setup: { step: "partner" },
      wedding: { id: "wed_old", setup: { step: "partner" } },
    });
    expect(api.writes()).toEqual(['POST /weddings {"displayName":"Mia & Sam"}']);
  });

  it("asks nothing of the list on the first try", async () => {
    const api = new FakeApi({});
    await createWedding(api.fetch, "Mia & Sam");
    expect(api.count("GET", /^\/weddings$/)).toBe(0);
  });

  const retry = async (weddings: ReturnType<typeof wedding>[], known: string[] = []) => {
    const api = new FakeApi({ weddings });
    const answer = await createWedding(api.fetch, "Mia & Sam", new Set(known));
    return { api, answer };
  };

  it("takes up, on a retry, the wedding an earlier try made", async () => {
    const { api, answer } = await retry([inSetup("partner", { id: "wed_made" })]);
    expect(answer).toMatchObject({ ok: true, wedding: { id: "wed_made" } });
    expect(api.writes()).toEqual([]);
  });

  describe("where somebody else could have seated them on a wedding of that name", () => {
    const MIA = { osnProfileId: "usr_owner", handle: "mia", role: "owner" };
    const theirs = inSetup("partner", { id: "wed_theirs" });
    const sharedHosts = () => json({ hosts: [{ ...MIA, osnProfileId: "usr_else" }, MIA] });
    const again = (api: FakeApi) => createWedding(api.fetch, "Mia & Sam", new Set());

    it("makes a new one when another holds a seat on the match", async () => {
      const api = new FakeApi({ weddings: [theirs] });
      api.next("GET", /wed_theirs\/hosts/, sharedHosts);
      expect(await again(api)).toMatchObject({ ok: true, wedding: { id: "wed_new" } });
      expect(api.count("POST", /^\/weddings$/)).toBe(1);
    });

    it("takes up their own though the shared one is older", async () => {
      const api = new FakeApi({ weddings: [theirs, inSetup("partner", { id: "wed_made" })] });
      api.next("GET", /wed_theirs\/hosts/, sharedHosts);
      expect(await again(api)).toMatchObject({ ok: true, wedding: { id: "wed_made" } });
      expect(api.writes()).toEqual([]);
    });

    it("sees a seat given after the list was read", async () => {
      const api = new FakeApi({ weddings: [theirs] });
      api.next("GET", /^\/weddings$/, () => {
        api.world.hosts = [{ ...MIA, osnProfileId: "usr_else" }, MIA];
        return json({ weddings: [theirs] });
      });
      expect(await again(api)).toMatchObject({ ok: true, wedding: { id: "wed_new" } });
    });

    it.each([
      ["is refused", () => json({}, 500)],
      ["names nobody", () => json({})],
      ["never arrives", drop],
    ])("makes nothing while the read of its seats %s, and tries again", async (_why, answer) => {
      const api = new FakeApi({ weddings: [theirs] });
      api.next("GET", /wed_theirs\/hosts/, answer);
      expect(await again(api)).toMatchObject({ ...refused, lost: true });
      expect(api.writes()).toEqual([]);
      expect(await again(api)).toMatchObject({ ok: true, wedding: { id: "wed_theirs" } });
    });
  });

  it.each([
    ["was there before", inSetup("partner"), ["wed_a"]],
    ["is somebody else's", inSetup("partner", { role: "editor" }), []],
    ["has gone past the first page", inSetup("country"), []],
    ["has finished setup", wedding(), []],
    ["has another name", inSetup("partner", { displayName: "Mia & Samuel" }), []],
  ])("makes a new one, on a retry, when the wedding of that name %s", async (_why, one, known) => {
    const { api, answer } = await retry([one], known);
    expect(answer).toMatchObject({ ok: true, wedding: { id: "wed_new" } });
    expect(api.count("POST", /^\/weddings$/)).toBe(1);
  });

  it("makes nothing on a retry while the list cannot be read", async () => {
    const api = new FakeApi({});
    api.next("GET", /^\/weddings$/, () => json({}, 500));
    expect(await createWedding(api.fetch, "Mia & Sam", new Set())).toMatchObject(refused);
    expect(api.writes()).toEqual([]);
  });
});

describe("saveAnswers", () => {
  it("answers the saved profile and gives it to the settings the dashboard reads", async () => {
    const api = new FakeApi({ weddings: [inSetup("size")] });
    const answer = await saveAnswers(api.fetch, "wed_a", { guestCountEstimate: 80 });
    expect(answer).toMatchObject({ ok: true, profile: { guestCountEstimate: 80 } });
    expect(settingsAccessor("wed_a")()?.guestCountEstimate).toBe(80);
  });

  it("gives a budget already read the new total and currency, and leaves its lines", async () => {
    const api = new FakeApi({ weddings: [inSetup("plan", { tier: "gold" })] });
    const read = { items: [], payments: [], budgetTotalMinor: 100, currency: "AUD" };
    setCachedBudget("wed_a", read);
    await saveAnswers(api.fetch, "wed_a", { currency: "GBP", budgetTotalMinor: 4_000_000 });
    expect(budgetAccessor("wed_a")()).toEqual({
      ...read,
      budgetTotalMinor: 4_000_000,
      currency: "GBP",
    });
  });

  it("reads the budget again when the read that was out went before the save", async () => {
    const api = new FakeApi({ weddings: [inSetup("plan", { tier: "gold" })] });
    const budget = (budgetTotalMinor: number) =>
      json({ items: [], payments: [], budgetTotalMinor, currency: "AUD" });
    const old = held();
    api.next("GET", /budget/, old.response);
    const reading = ensureBudget("wed_a", api.fetch);
    api.next("GET", /budget/, () => budget(700));
    await saveAnswers(api.fetch, "wed_a", { budgetTotalMinor: 700 });
    old.answer(budget(100));
    await reading;
    await vi.waitFor(() => expect(budgetAccessor("wed_a")()?.budgetTotalMinor).toBe(700));
  });

  describe("the checklist and the gift list already read", () => {
    const task = (id: string) => ({ id, title: id }) as unknown as TaskRow;
    const AUD = { currency: "AUD" } as RegistrySnapshot;
    const answer = (api: FakeApi, answers: Parameters<typeof saveAnswers>[2]) =>
      saveAnswers(api.fetch, "wed_a", answers);

    it("has its due dates read again after a new month, there and then", async () => {
      const api = new FakeApi({ weddings: [inSetup("month", { tier: "gold" })] });
      setCachedTasks("wed_a", [task("old")]);
      api.next("GET", /tasks/, () => json({ tasks: [task("new")], viewerHostId: null }));
      await answer(api, { weddingMonth: "2027-04" });
      await vi.waitFor(() => {
        expect(tasksAccessor("wed_a")()?.map(({ id }) => id)).toEqual(["new"]);
      });
    });

    it("is asked for again when a new month drops the first read of it", async () => {
      const api = new FakeApi({ weddings: [inSetup("month", { tier: "gold" })] });
      const old = held();
      api.next("GET", /tasks/, old.response);
      const reading = ensureTasks("wed_a", api.fetch);
      api.next("GET", /tasks/, () => json({ tasks: [task("new")], viewerHostId: null }));
      await answer(api, { weddingMonth: "2027-04" });
      old.answer(json({ tasks: [task("old")], viewerHostId: null }));
      await reading;
      await vi.waitFor(() => {
        expect(tasksAccessor("wed_a")()?.map(({ id }) => id)).toEqual(["new"]);
      });
      expect(api.count("GET", /tasks/)).toBe(2);
    });

    it("reads no checklist that nobody has opened, and none for another answer", async () => {
      const api = new FakeApi({ weddings: [inSetup("month", { tier: "gold" })] });
      setCachedTasks("wed_a", [task("old")]);
      await answer(api, { country: "GB" });
      expect(hasCachedTasks("wed_a")).toBe(true);
      __resetTasksCache();
      await answer(api, { weddingMonth: "2027-04" });
      expect(api.count("GET", /tasks/)).toBe(0);
    });

    it("is read again in a new currency, and kept in the same one", async () => {
      const api = new FakeApi({ weddings: [inSetup("size", { tier: "gold" })] });
      setCachedRegistry("wed_a", AUD);
      await answer(api, { currency: "AUD" });
      expect(hasCachedRegistry("wed_a")).toBe(true);
      await answer(api, { currency: "GBP" });
      expect(hasCachedRegistry("wed_a")).toBe(false);
    });

    it("drops a read of the gift list that went before the currency changed", async () => {
      const api = new FakeApi({ weddings: [inSetup("size", { tier: "gold" })] });
      let land!: (snapshot: RegistrySnapshot) => void;
      const reading = ensureRegistryLoaded(
        "wed_a",
        () => new Promise<RegistrySnapshot>((resolve) => (land = resolve)),
      );
      await answer(api, { currency: "GBP" });
      land(AUD);
      expect(await reading).toBe(false);
      expect(hasCachedRegistry("wed_a")).toBe(false);
    });
  });

  it("hands back the reason a refusal names", async () => {
    const api = new FakeApi({ weddings: [inSetup("size")] });
    api.next("PUT", /settings/, () => json({ error: "currency_locked_by_cash_gifts" }, 409));
    expect(await saveAnswers(api.fetch, "wed_a", { currency: "GBP" })).toMatchObject({
      ok: false,
      code: "currency_locked_by_cash_gifts",
    });
  });

  it.each([
    ["wedding_month_in_past", "That month has passed. Choose a later one."],
    ["unknown_country", "Choose a country from the list."],
    ["unknown_currency", "Choose a currency from the list."],
    ["owner_only_fields", "Only an owner of this wedding can change this."],
    ["forbidden", "Only an owner can set up this wedding."],
    ["read_only_role", "Only an owner can set up this wedding."],
  ])("says what is wrong for %s", async (error, message) => {
    const api = new FakeApi({ weddings: [inSetup("size")] });
    api.next("PUT", /settings/, () => json({ error }, 400));
    expect(await saveAnswers(api.fetch, "wed_a", {})).toMatchObject({ ok: false, message });
  });

  it("keeps its answer in those settings when a read sent before it answers after", async () => {
    const api = new FakeApi({ weddings: [inSetup("size")] });
    const old = held();
    api.next("GET", /settings/, old.response);
    const reading = readAnswers(api.fetch, "wed_a");
    await saveAnswers(api.fetch, "wed_a", { guestCountEstimate: 90 });
    old.answer(json({ wedding: profile({ guestCountEstimate: 10 }) }));
    await reading;
    expect(settingsAccessor("wed_a")()?.guestCountEstimate).toBe(90);
  });
});

describe("reach", () => {
  it("goes on past a step an older API refuses", async () => {
    const api = new FakeApi({ weddings: [inSetup("partner")] });
    api.next("PUT", /onboarding/, () => json({ error: "Missing or invalid fields" }, 400));
    expect(await reach(api.fetch, "wed_a", "country")).toEqual({
      ok: true,
      setup: { step: "country" },
    });
  });

  it("answers the page a co-owner has got to, when that is further", async () => {
    const api = new FakeApi({ weddings: [inSetup("size")] });
    expect(await reach(api.fetch, "wed_a", "country")).toEqual({
      ok: true,
      setup: { step: "size" },
    });
  });

  it("never answers a page before the one asked for", async () => {
    const api = new FakeApi({ weddings: [inSetup("country")] });
    api.next("PUT", /onboarding/, () => json({ setup: { step: "partner" } }));
    expect(await reach(api.fetch, "wed_a", "month")).toEqual({
      ok: true,
      setup: { step: "month" },
    });
  });

  it("answers no setup once a co-owner has finished it", async () => {
    const api = new FakeApi({ weddings: [wedding()] });
    expect(await reach(api.fetch, "wed_a", "month")).toEqual({ ok: true, setup: null });
  });
});

describe("complete", () => {
  it("finishes setup", async () => {
    const api = new FakeApi({ weddings: [inSetup("size")] });
    expect(await complete(api.fetch, "wed_a")).toEqual({ ok: true, setup: null });
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/onboarding {"completed":true}']);
  });
});
