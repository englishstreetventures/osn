import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

const downloadBlob = vi.fn();
vi.mock("../../src/lib/download", () => ({
  downloadBlob: (name: string, blob: Blob) => downloadBlob(name, blob),
}));

import SettingsPanel from "../../src/components/SettingsPanel";
import {
  __resetBudgetCache,
  type BudgetSnapshot,
  ensureBudgetLoaded,
  hasCachedBudget,
  setCachedBudget,
} from "../../src/lib/budget-store";
import { localDay } from "../../src/lib/days";
import { __resetHostsCache, setFreshHosts } from "../../src/lib/hosts-store";
import { __resetModuleRowsStore } from "../../src/lib/module-rows-store";
import {
  __resetRegistryCache,
  hasCachedRegistry,
  type RegistrySnapshot,
  setCachedRegistry,
} from "../../src/lib/registry-store";
import { inSettingsTurn } from "../../src/lib/settings-saved";
import {
  ensureSettingsLoaded,
  patchBudgetTotal,
  settingsAccessor,
  settingsFailedAccessor,
} from "../../src/lib/settings-store";
import { __resetTasksCache, hasCachedTasks, setCachedTasks } from "../../src/lib/tasks-store";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../test-support/mocks";
import { NO_BUDGET } from "../test-support/vendor-budget-server";

const EXPORT_PAGE = { href: "#/w/wed_1/settings/export", onOpen: () => {} };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const PROFILE = {
  id: "wed_1",
  slug: "aisha-and-ben",
  displayName: "Aisha & Ben",
  country: "NZ" as string | null,
  weddingMonth: "2027-03",
  weddingDate: "2027-03-01",
  guestCountEstimate: 120,
  currency: "AUD",
  budgetTotalMinor: 4_500_000,
  rsvpDeadline: "2027-02-20",
  rsvpDeadlineTimezone: "Australia/Sydney",
};

const EMPTY_PROFILE = {
  ...PROFILE,
  country: null,
  weddingMonth: null,
  weddingDate: null,
  guestCountEstimate: null,
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
};

const { weddingMonth: _month, ...WITHOUT_MONTH } = PROFILE;

const OLD_API_PROFILE = { ...WITHOUT_MONTH, weddingDate: "2027-03-20" };

const monthSelect = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Month" });
const yearSelect = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Year" });

const choose = (select: HTMLSelectElement, value: string) =>
  fireEvent.change(select, { target: { value } });

function sentMonth(call: number) {
  const [, init] = authFetchMock.mock.calls[call] as [string, RequestInit];
  const body = JSON.parse(String(init.body)) as Record<string, unknown>;
  return { weddingMonth: body.weddingMonth, weddingDate: body.weddingDate };
}

async function openAsOwner(wedding: unknown) {
  authFetchMock.mockResolvedValueOnce(json({ wedding }));
  render(() => <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />);
  await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());
}

async function saveAnswered(wedding: unknown) {
  toastSuccess.mockClear();
  authFetchMock.mockResolvedValueOnce(json({ wedding }));
  fireEvent.click(screen.getByText("Save settings"));
  await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
}

describe("SettingsPanel", () => {
  beforeEach(() => setFreshHosts("wed_1", []));
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    __resetHostsCache();
    downloadBlob.mockReset();
    __resetModuleRowsStore();
  });

  it("draws no column beside settings that could not be read", async () => {
    authFetchMock.mockResolvedValueOnce(json({ error: "internal" }, 500));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("sends a host whose session ended to sign in from the read of the people", async () => {
    __resetHostsCache();
    authFetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/hosts")
        ? new Response(null, { status: 401 })
        : json({ wedding: PROFILE }),
    );
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(screen.queryByText("Couldn't load the names.")).toBeNull();
  });

  it("loads and seeds the form from the profile", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));

    await waitFor(() => {
      expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy();
    });
    const slug = screen.getByRole("textbox", { name: "Invite link" }) as HTMLInputElement;
    expect([slug.value, slug.readOnly]).toEqual(["aisha-and-ben", true]);
    expect(slug).toHaveAccessibleDescription(/can.t be changed/);
    expect([monthSelect().value, yearSelect().value]).toEqual(["03", "2027"]);
    expect(screen.getByRole("group", { name: "Wedding month" })).toBeTruthy();
    expect(monthSelect()).toHaveAccessibleDescription(
      "Ceremonies in different months? Choose the first.",
    );
    expect(screen.getByRole("region", { name: "What your guests see" })).toHaveTextContent(
      "They also see AUD on the registry. The rest is for you and your co-hosts.",
    );
    expect(screen.getByDisplayValue("120")).toBeTruthy();
  });

  it("PUTs the parsed form and reports the rename up", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    const onWeddingUpdated = vi.fn();
    render(() => (
      <SettingsPanel
        exportPage={EXPORT_PAGE}
        weddingId="wed_1"
        tier="gold"
        canManage
        onWeddingUpdated={onWeddingUpdated}
      />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    fireEvent.input(screen.getByDisplayValue("Aisha & Ben"), {
      target: { value: "Aisha & Benjamin" },
    });
    authFetchMock.mockResolvedValueOnce(
      json({ wedding: { ...PROFILE, displayName: "Aisha & Benjamin" } }),
    );
    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
    const [url, init] = authFetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe("https://api.test/api/organiser/weddings/wed_1/settings");
    expect(init.method).toBe("PUT");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.displayName).toBe("Aisha & Benjamin");
    expect(body.currency).toBe("AUD");
    expect("slug" in body).toBe(false);
    expect(onWeddingUpdated).toHaveBeenCalledWith({
      displayName: "Aisha & Benjamin",
      slug: "aisha-and-ben",
    });
  });

  it("writes the save's answer into the profile cache the Overview reads", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    fireEvent.input(screen.getByDisplayValue("Aisha & Ben"), {
      target: { value: "Aisha & Benjamin" },
    });
    authFetchMock.mockResolvedValueOnce(
      json({ wedding: { ...PROFILE, displayName: "Aisha & Benjamin" } }),
    );
    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
    expect(settingsAccessor("wed_1")()?.displayName).toBe("Aisha & Benjamin");
    const overviewRead = vi.fn(async () => PROFILE);
    await ensureSettingsLoaded("wed_1", overviewRead);
    expect(overviewRead).not.toHaveBeenCalled();
  });

  it("reads the profile on every visit, even with a fresh one cached, and keeps the answer", async () => {
    await ensureSettingsLoaded("wed_1", async () => PROFILE);
    authFetchMock.mockResolvedValueOnce(
      json({ wedding: { ...PROFILE, weddingMonth: "2027-04", weddingDate: "2027-04-01" } }),
    );
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));

    await waitFor(() => expect(monthSelect().value).toBe("04"));
    expect(yearSelect().value).toBe("2027");
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    expect(settingsAccessor("wed_1")()?.weddingMonth).toBe("2027-04");
  });

  it("leaves a budget total saved while its read was out in the cache", async () => {
    let answer!: (res: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    await ensureSettingsLoaded("wed_1", async () => PROFILE);
    const panel = render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
    panel.unmount();
    patchBudgetTotal("wed_1", 700_000);
    answer(json({ wedding: PROFILE }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(settingsAccessor("wed_1")()?.budgetTotalMinor).toBe(700_000);
  });

  describe("a refused profile read", () => {
    it("sends a signed-out organiser to sign in, and caches nothing", async () => {
      authFetchMock.mockResolvedValueOnce(json({ error: "unauthorised" }, 401));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
      ));
      await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
      expect(settingsAccessor("wed_1")()).toBeNull();
    });

    it("names the refusal's status, and caches nothing", async () => {
      authFetchMock.mockResolvedValueOnce(json({ error: "Forbidden" }, 403));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
      ));
      expect(await screen.findByText("Could not load the wedding profile (403).")).toBeTruthy();
      expect(settingsAccessor("wed_1")()).toBeNull();
      expect(settingsFailedAccessor("wed_1")()).toBe(true);
    });

    it("stops the Overview drawing a cached profile once the panel's read is refused", async () => {
      await ensureSettingsLoaded("wed_1", async () => PROFILE);
      authFetchMock.mockResolvedValueOnce(json({ error: "Forbidden" }, 403));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
      ));
      expect(await screen.findByText("Could not load the wedding profile (403).")).toBeTruthy();
      expect(settingsAccessor("wed_1")()).toBeNull();
    });

    it("blames the API being out of reach when the read never answers", async () => {
      authFetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
      ));
      expect(
        await screen.findByText("Could not load the wedding profile. Is the API running?"),
      ).toBeTruthy();
    });
  });

  it("saves a month chosen in MonthField, with its 1st for an old API", async () => {
    await openAsOwner(PROFILE);
    choose(monthSelect(), "09");
    await saveAnswered({ ...PROFILE, weddingMonth: "2027-09", weddingDate: "2027-09-01" });

    expect(sentMonth(1)).toEqual({ weddingMonth: "2027-09", weddingDate: "2027-09-01" });
    expect(settingsAccessor("wed_1")()?.weddingMonth).toBe("2027-09");
  });

  it("holds the month and the year while a save is out", async () => {
    await openAsOwner(PROFILE);
    let answer!: (res: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(monthSelect()).toBeDisabled());
    expect(yearSelect()).toBeDisabled();
    expect([monthSelect().value, yearSelect().value]).toEqual(["03", "2027"]);
    answer(json({ wedding: PROFILE }));
    await waitFor(() => expect(monthSelect()).toBeEnabled());
  });

  it("keeps the chosen month through a refused save, and sends it on the retry", async () => {
    await openAsOwner(PROFILE);
    choose(monthSelect(), "09");
    authFetchMock.mockResolvedValueOnce(json({ error: "internal" }, 500));
    fireEvent.click(screen.getByText("Save settings"));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await waitFor(() => expect(monthSelect()).toBeEnabled());
    expect([monthSelect().value, yearSelect().value]).toEqual(["09", "2027"]);

    await saveAnswered({ ...PROFILE, weddingMonth: "2027-09", weddingDate: "2027-09-01" });
    expect(sentMonth(2)).toEqual({ weddingMonth: "2027-09", weddingDate: "2027-09-01" });
  });

  it("sends nulls for cleared optional fields", async () => {
    await openAsOwner(EMPTY_PROFILE);
    expect([monthSelect().value, yearSelect().value]).toEqual(["", ""]);
    await saveAnswered(EMPTY_PROFILE);

    const [, init] = authFetchMock.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.weddingMonth).toBeNull();
    expect(body.weddingDate).toBeNull();
    expect(body.guestCountEstimate).toBeNull();
  });

  it("sends null for both once a month goes back to not decided", async () => {
    await openAsOwner(PROFILE);
    choose(monthSelect(), "");
    await saveAnswered(EMPTY_PROFILE);

    expect(sentMonth(1)).toEqual({ weddingMonth: null, weddingDate: null });
  });

  describe("an API that answers only the date", () => {
    it("shows its month, and is sent its exact date back while the month holds", async () => {
      await openAsOwner(OLD_API_PROFILE);
      expect([monthSelect().value, yearSelect().value]).toEqual(["03", "2027"]);
      await saveAnswered(OLD_API_PROFILE);

      expect(sentMonth(1)).toEqual({ weddingMonth: "2027-03", weddingDate: "2027-03-20" });
    });

    it("is sent the 1st of another month, and from then on the date it last answered", async () => {
      await openAsOwner(OLD_API_PROFILE);
      choose(monthSelect(), "09");
      await saveAnswered({ ...OLD_API_PROFILE, weddingDate: "2027-09-01" });
      expect(sentMonth(1)).toEqual({ weddingMonth: "2027-09", weddingDate: "2027-09-01" });

      choose(monthSelect(), "03");
      await saveAnswered({ ...OLD_API_PROFILE, weddingDate: "2027-03-01" });
      expect(sentMonth(2)).toEqual({ weddingMonth: "2027-03", weddingDate: "2027-03-01" });
    });

    it("is sent back, on the next save, the exact date a save answered", async () => {
      await openAsOwner(PROFILE);
      await saveAnswered(OLD_API_PROFILE);
      expect(sentMonth(1)).toEqual({ weddingMonth: "2027-03", weddingDate: "2027-03-01" });

      await saveAnswered(OLD_API_PROFILE);
      expect(sentMonth(2)).toEqual({ weddingMonth: "2027-03", weddingDate: "2027-03-20" });
    });

    it("reads a null date as not decided", async () => {
      await openAsOwner({ ...OLD_API_PROFILE, weddingDate: null });
      expect([monthSelect().value, yearSelect().value]).toEqual(["", ""]);
      await saveAnswered({ ...OLD_API_PROFILE, weddingDate: null });

      expect(sentMonth(1)).toEqual({ weddingMonth: null, weddingDate: null });
    });
  });

  it("seeds the RSVP deadline and explains what guests get", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    expect(screen.getByText("RSVP by")).toBeTruthy();
    expect(screen.getByText(/20 February 2027/)).toBeTruthy();
    expect(screen.getByText(/Australia\/Sydney/)).toBeTruthy();
    expect(screen.getByText(/You can still record late ones/)).toBeTruthy();
  });

  it("offers to leave RSVPs open when no deadline is set", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: EMPTY_PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    expect(screen.getByText(/Leave this empty to keep replies open/)).toBeTruthy();
    expect(screen.queryByText(/You can still record late ones/)).toBeNull();
  });

  it("stamps the organiser's own zone when they pick a deadline", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: EMPTY_PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /RSVP by, no date set/ }));
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());
    const todayLabel = new Intl.DateTimeFormat("en-AU", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(epochMilliseconds());
    fireEvent.click(screen.getByRole("gridcell", { name: todayLabel }));

    authFetchMock.mockResolvedValueOnce(json({ wedding: EMPTY_PROFILE }));
    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [, init] = authFetchMock.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.rsvpDeadline).toBe(localDay(epochMilliseconds()));
    expect(body.rsvpDeadlineTimezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("sends both halves of the deadline as null when it is cleared", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: EMPTY_PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    authFetchMock.mockResolvedValueOnce(json({ wedding: EMPTY_PROFILE }));
    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [, init] = authFetchMock.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.rsvpDeadline).toBeNull();
    expect(body.rsvpDeadlineTimezone).toBeNull();
  });

  describe("where they are based, and their currency", () => {
    beforeAll(async () => {
      await import("../../src/components/PlaceFields");
    });

    const country = () =>
      screen.findByRole<HTMLInputElement>("combobox", { name: "Where you are based" });
    const currency = () => screen.findByRole<HTMLSelectElement>("combobox", { name: "Currency" });

    function sent(call: number) {
      const [, init] = authFetchMock.mock.calls[call] as [string, RequestInit];
      return JSON.parse(String(init.body)) as Record<string, unknown>;
    }

    async function chooseCountry(name: string) {
      const field = await country();
      fireEvent.input(field, { target: { value: name } });
      if (name !== "") fireEvent.click(await screen.findByRole("option", { name }));
    }

    it("shows both, and saves another country without touching the currency", async () => {
      await openAsOwner(PROFILE);
      expect((await country()).value).toBe("New Zealand");
      expect((await currency()).value).toBe("AUD");
      expect(screen.getByText("Changing this does not change your currency.")).toBeTruthy();
      await chooseCountry("France");
      expect((await currency()).value).toBe("AUD");
      await saveAnswered({ ...PROFILE, country: "FR" });
      expect(sent(1)).toMatchObject({ country: "FR", currency: "AUD" });
    });

    it("saves a currency from the list, and sends no country that did not change", async () => {
      await openAsOwner(PROFILE);
      choose(await currency(), "NZD");
      await saveAnswered({ ...PROFILE, currency: "NZD" });
      expect(sent(1).currency).toBe("NZD");
      expect("country" in sent(1)).toBe(false);
    });

    it("sends null for a country that is cleared", async () => {
      await openAsOwner(PROFILE);
      await chooseCountry("");
      await saveAnswered({ ...PROFILE, country: null });
      expect(sent(1).country).toBeNull();
    });

    it("saves the rest of a wedding whose currency is not on the list, as it is", async () => {
      const old = { ...PROFILE, currency: "XTS" };
      await openAsOwner(old);
      expect((await currency()).value).toBe("XTS");
      await saveAnswered(old);
      expect(sent(1).currency).toBe("XTS");
    });

    it.each([true, false])(
      "draws a currency code the browser refuses, as it is, with canManage %s",
      async (canManage) => {
        authFetchMock.mockResolvedValueOnce(json({ wedding: { ...PROFILE, currency: "A$" } }));
        render(() => (
          <SettingsPanel
            exportPage={EXPORT_PAGE}
            weddingId="wed_1"
            tier="gold"
            canManage={canManage}
          />
        ));
        const role = canManage ? "combobox" : "textbox";
        const money = await screen.findByRole<HTMLInputElement>(role, { name: "Currency" });
        await waitFor(() => expect(money.value).toBe("A$"));
      },
    );

    it("reads no country from an older API as none", async () => {
      const { country: _none, ...old } = PROFILE;
      await openAsOwner(old);
      expect((await country()).value).toBe("");
      await saveAnswered(old);
      expect("country" in sent(1)).toBe(false);
    });

    it.each([
      ["with a country", "NZ", "New Zealand"],
      ["with none", null, "Not chosen"],
    ])("draws both as text for a co-host, %s", async (_what, code, name) => {
      authFetchMock.mockResolvedValueOnce(json({ wedding: { ...PROFILE, country: code } }));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage={false} />
      ));
      const place = await screen.findByDisplayValue(name);
      expect(place).toBe(screen.getByRole("textbox", { name: "Where you are based" }));
      expect((place as HTMLInputElement).readOnly).toBe(true);
      const money = screen.getByRole<HTMLInputElement>("textbox", { name: "Currency" });
      expect([money.value, money.readOnly]).toEqual(["AUD Australian Dollar", true]);
      expect(screen.queryByRole("combobox")).toBeNull();
      expect(screen.queryByText(/Changing this/)).toBeNull();
    });

    it("lets an owner who becomes a co-host save the RSVP-by date over text that named no country", async () => {
      const [canManage, setCanManage] = createSignal(true);
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      render(() => (
        <SettingsPanel
          exportPage={EXPORT_PAGE}
          weddingId="wed_1"
          tier="gold"
          canManage={canManage()}
          canEditRsvpDeadline
        />
      ));
      fireEvent.input(await country(), { target: { value: "atlantis" } });
      fireEvent.click(screen.getByText("Save settings"));
      expect((await screen.findByRole("alert")).textContent).toBe(
        "Choose a country from the list.",
      );
      expect(authFetchMock).toHaveBeenCalledTimes(1);
      setCanManage(false);
      const save = await screen.findByText("Save RSVP-by date");
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      fireEvent.click(save);
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
      expect(sent(1)).toEqual({
        rsvpDeadline: PROFILE.rsvpDeadline,
        rsvpDeadlineTimezone: PROFILE.rsvpDeadlineTimezone,
      });
    });

    it("waits its turn behind a save of setup that is still out", async () => {
      let answer!: () => void;
      const before = inSettingsTurn("wed_1", () => new Promise<void>((go) => (answer = go)));
      await openAsOwner(PROFILE);
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      fireEvent.click(screen.getByText("Save settings"));
      await waitFor(async () => expect(await country()).toBeDisabled());
      expect(authFetchMock).toHaveBeenCalledTimes(1);
      answer();
      await before;
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
      expect(authFetchMock).toHaveBeenCalledTimes(2);
    });

    it("holds both while a save is out", async () => {
      await openAsOwner(PROFILE);
      await country();
      let answer!: (res: Response) => void;
      authFetchMock.mockImplementationOnce(() => new Promise<Response>((go) => (answer = go)));
      fireEvent.click(screen.getByText("Save settings"));
      await waitFor(async () => expect(await country()).toBeDisabled());
      expect(await currency()).toBeDisabled();
      answer(json({ wedding: PROFILE }));
      await waitFor(async () => expect(await country()).toBeEnabled());
    });

    it.each([
      ["wedding_month_in_past", "That month has passed. Choose a later one."],
      ["unknown_country", "Choose a country from the list."],
      ["unknown_currency", "Choose a currency from the list."],
    ])("says what was refused with %s", async (error, words) => {
      await openAsOwner(PROFILE);
      authFetchMock.mockResolvedValueOnce(json({ error }, 400));
      fireEvent.click(screen.getByText("Save settings"));
      await waitFor(() => expect(toastError).toHaveBeenCalledWith(words));
    });
  });

  it("offers the saved month after it has passed, and no other month of its year", async () => {
    await openAsOwner({ ...PROFILE, weddingMonth: "2024-03", weddingDate: "2024-03-01" });
    expect([...monthSelect().options].map((option) => option.value)).toEqual(["", "03"]);
    choose(yearSelect(), "2099");
    choose(monthSelect(), "06");
    choose(yearSelect(), "2024");
    expect([monthSelect().value, yearSelect().value]).toEqual(["03", "2024"]);
  });

  it("renders read-only for a viewer co-host", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage={false} />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    expect(screen.queryByText("Save settings")).toBeNull();
    expect(screen.queryByText("Save RSVP-by date")).toBeNull();
    expect(screen.getByText(/Only the wedding.s owner can change these settings/)).toBeTruthy();
    expect((screen.getByDisplayValue("Aisha & Ben") as HTMLInputElement).disabled).toBe(true);
    const month = screen.getByRole<HTMLInputElement>("textbox", { name: "Wedding month" });
    expect([month.value, month.readOnly]).toEqual(["March 2027", true]);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/Ceremonies in different months/)).toBeNull();
    expect(screen.queryByRole("button", { name: /RSVP by/ })).toBeNull();
  });

  it("lets an editor co-host change the RSVP-by date and nothing else", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: EMPTY_PROFILE }));
    render(() => (
      <SettingsPanel
        exportPage={EXPORT_PAGE}
        weddingId="wed_1"
        tier="gold"
        canManage={false}
        canEditRsvpDeadline
      />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    expect((screen.getByDisplayValue("Aisha & Ben") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/RSVP-by date is yours to set/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /RSVP by, no date set/ }));
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());
    const todayLabel = new Intl.DateTimeFormat("en-AU", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(epochMilliseconds());
    fireEvent.click(screen.getByRole("gridcell", { name: todayLabel }));

    authFetchMock.mockResolvedValueOnce(json({ wedding: EMPTY_PROFILE }));
    fireEvent.click(screen.getByText("Save RSVP-by date"));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [, init] = authFetchMock.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.rsvpDeadline).toBe(localDay(epochMilliseconds()));
    expect(body.rsvpDeadlineTimezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(Object.keys(body).toSorted()).toEqual(["rsvpDeadline", "rsvpDeadlineTimezone"]);
  });

  it("lets an editor co-host clear a deadline that already exists", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    render(() => (
      <SettingsPanel
        exportPage={EXPORT_PAGE}
        weddingId="wed_1"
        tier="gold"
        canManage={false}
        canEditRsvpDeadline
      />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    const trigger = screen.getByRole("button", { name: /20 February 2027/ });
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Clear date" }));

    authFetchMock.mockResolvedValueOnce(json({ wedding: EMPTY_PROFILE }));
    fireEvent.click(screen.getByText("Save RSVP-by date"));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [, init] = authFetchMock.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toEqual({ rsvpDeadline: null, rsvpDeadlineTimezone: null });
  });

  it("refuses to move the RSVP-by date into the past, without a request", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(isoToEpochMilliseconds("2027-02-19T08:00:00"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /20 February 2027/ }));
    await waitFor(() => expect(screen.getByRole("grid")).toBeTruthy());
    fireEvent.click(screen.getByRole("gridcell", { name: /\b18 February 2027/ }));

    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(String(toastError.mock.calls[0]?.[0])).toMatch(/past/i);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("saves a wedding whose deadline already lapsed, untouched", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ wedding: { ...PROFILE, rsvpDeadline: "2020-01-01" } }),
    );
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    authFetchMock.mockResolvedValueOnce(
      json({ wedding: { ...PROFILE, rsvpDeadline: "2020-01-01" } }),
    );
    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [, init] = authFetchMock.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.rsvpDeadline).toBe("2020-01-01");
  });

  it("blames permission, not the fields, when a save is refused", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    authFetchMock.mockResolvedValueOnce(
      json({ error: "owner_only_fields", fields: ["displayName"] }, 403),
    );
    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(String(toastError.mock.calls[0]?.[0])).toMatch(/permission/i);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("says money gifts hold the currency, not the fields, when that is the refusal", async () => {
    authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
    render(() => (
      <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());

    authFetchMock.mockResolvedValueOnce(json({ error: "currency_locked_by_cash_gifts" }, 409));
    fireEvent.click(screen.getByText("Save settings"));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    const message = String(toastError.mock.calls[0]?.[0]);
    expect(message).toMatch(/Turn money gifts off in Registry settings/);
    expect(message).toMatch(/reload/i);
    expect(message).not.toMatch(/check the fields/i);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  describe("the danger zone", () => {
    it("is offered to an owner", async () => {
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      render(() => (
        <SettingsPanel
          exportPage={EXPORT_PAGE}
          weddingId="wed_1"
          tier="gold"
          canManage
          onWeddingDeleted={vi.fn()}
        />
      ));
      expect(await screen.findByRole("button", { name: "Delete wedding…" })).toBeInTheDocument();
    });

    it("is not offered to a co-host", async () => {
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      render(() => (
        <SettingsPanel
          exportPage={EXPORT_PAGE}
          weddingId="wed_1"
          tier="gold"
          canManage={false}
          canEditRsvpDeadline
          onWeddingDeleted={vi.fn()}
        />
      ));
      await screen.findByDisplayValue("Aisha & Ben");
      expect(screen.queryByRole("button", { name: "Delete wedding…" })).toBeNull();
    });
  });

  describe("the plan, and a code to raise it", () => {
    it("names an owner's plan and offers a code below Crimson", async () => {
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="ivory" canManage />
      ));
      expect(await screen.findByText(/this wedding is on Ivory/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Have a code?" })).toBeInTheDocument();
    });

    it("offers no code on Crimson, which a code cannot raise", async () => {
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="crimson" canManage />
      ));
      expect(await screen.findByText(/this wedding is on Crimson/i)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Have a code?" })).toBeNull();
    });

    it("shows a co-host the plan and no code", async () => {
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      render(() => (
        <SettingsPanel
          exportPage={EXPORT_PAGE}
          weddingId="wed_1"
          tier="ivory"
          canManage={false}
          canEditRsvpDeadline
        />
      ));
      await screen.findByDisplayValue("Aisha & Ben");
      expect(screen.getByText(/this wedding is on Ivory/i)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Have a code?" })).toBeNull();
    });

    it("reports a redeemed code's tier up", async () => {
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      const onTierRaised = vi.fn();
      render(() => (
        <SettingsPanel
          exportPage={EXPORT_PAGE}
          weddingId="wed_1"
          tier="ivory"
          canManage
          onTierRaised={onTierRaised}
        />
      ));
      fireEvent.click(await screen.findByRole("button", { name: "Have a code?" }));
      fireEvent.input(screen.getByLabelText("Code"), { target: { value: "3f9a-0c1e-b7d2-48aa" } });
      authFetchMock.mockResolvedValueOnce(json({ tier: "gold" }));
      fireEvent.click(screen.getByRole("button", { name: "Use code" }));
      await waitFor(() => expect(onTierRaised).toHaveBeenCalledWith("gold"));
    });
  });
  describe("downloads from locked modules", () => {
    function answer(counts: { budgetLines: number; tasks: number; gifts: number }) {
      authFetchMock.mockImplementation(async (url: string) => {
        if (url.endsWith("/module-rows")) return json(counts);
        if (url.endsWith(".csv")) return new Response("Header\r\n");
        return json({ wedding: PROFILE });
      });
    }
    const probes = () =>
      authFetchMock.mock.calls.filter(([url]) => String(url).endsWith("/module-rows"));

    it("lists each locked module that holds rows, in the page's tab order", async () => {
      answer({ budgetLines: 2, tasks: 0, gifts: 1 });
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="ivory" canManage />
      ));

      const section = await screen.findByRole("region", { name: "Download what you entered" });
      expect(screen.getByText("Your 2 budget lines are still here.")).toBeInTheDocument();
      expect(screen.getByText("Your 1 gift is still here.")).toBeInTheDocument();
      expect(screen.queryByText(/tasks? (is|are) still here/)).toBeNull();

      const buttons = section.querySelectorAll("button");
      expect(buttons).toHaveLength(2);
      buttons[0]!.focus();
      expect(document.activeElement).toBe(buttons[0]);
      expect(buttons[0]!).toHaveAccessibleDescription("Your 2 budget lines are still here.");

      fireEvent.click(buttons[0]!);
      await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
      expect(downloadBlob.mock.calls[0]![0]).toBe("cire-budget-aisha-and-ben.csv");
      expect(probes()).toHaveLength(1);
    });

    it("lists nothing when the locked modules hold no rows", async () => {
      answer({ budgetLines: 0, tasks: 0, gifts: 0 });
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="ivory" canManage />
      ));
      await screen.findByDisplayValue("Aisha & Ben");
      await waitFor(() => expect(probes()).toHaveLength(1));
      expect(screen.queryByRole("region", { name: "Download what you entered" })).toBeNull();
    });

    it("asks nothing for a wedding whose plan locks none of them", async () => {
      answer({ budgetLines: 2, tasks: 2, gifts: 2 });
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
      ));
      await screen.findByDisplayValue("Aisha & Ben");
      expect(probes()).toHaveLength(0);
      expect(screen.queryByText("Download what you entered")).toBeNull();
    });

    it("asks nothing and lists nothing for a co-host", async () => {
      answer({ budgetLines: 2, tasks: 2, gifts: 2 });
      render(() => (
        <SettingsPanel
          exportPage={EXPORT_PAGE}
          weddingId="wed_1"
          tier="ivory"
          canManage={false}
          canEditRsvpDeadline
        />
      ));
      await screen.findByDisplayValue("Aisha & Ben");
      expect(probes()).toHaveLength(0);
      expect(screen.queryByText("Download what you entered")).toBeNull();
    });
  });

  describe("the checklist's due dates", () => {
    afterEach(() => __resetTasksCache());

    async function saveAnswering(saved: unknown) {
      setCachedTasks("wed_1", []);
      await openAsOwner(PROFILE);
      await saveAnswered(saved);
    }

    it.each([
      ["moves the month", { ...PROFILE, weddingMonth: "2027-04", weddingDate: "2027-04-01" }],
      ["takes the month away", EMPTY_PROFILE],
      ["leaves the month where it was", { ...PROFILE, displayName: "Aisha & Benjamin" }],
    ])("are read again after an owner's save that %s", async (_name, saved) => {
      await saveAnswering(saved);
      expect(hasCachedTasks("wed_1")).toBe(false);
    });

    it("are kept after an editor's save, which sends no month", async () => {
      setCachedTasks("wed_1", []);
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      render(() => (
        <SettingsPanel
          exportPage={EXPORT_PAGE}
          weddingId="wed_1"
          tier="gold"
          canManage={false}
          canEditRsvpDeadline
        />
      ));
      await screen.findByDisplayValue("Aisha & Ben");
      authFetchMock.mockResolvedValueOnce(
        json({ wedding: { ...PROFILE, weddingMonth: "2027-04", weddingDate: "2027-04-01" } }),
      );
      fireEvent.click(screen.getByText("Save RSVP-by date"));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
      expect(hasCachedTasks("wed_1")).toBe(true);
    });
  });

  describe("the gift list's and the budget's currency", () => {
    afterEach(() => {
      __resetRegistryCache();
      __resetBudgetCache();
    });

    async function saveAnswering(saved: typeof PROFILE, loaded: typeof PROFILE = PROFILE) {
      setCachedRegistry("wed_1", { currency: "AUD" } as RegistrySnapshot);
      setCachedBudget("wed_1", NO_BUDGET);
      authFetchMock.mockResolvedValueOnce(json({ wedding: loaded }));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
      ));
      await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());
      authFetchMock.mockResolvedValueOnce(json({ wedding: saved }));
      fireEvent.click(screen.getByText("Save settings"));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
    }

    it("is read again after a save that leaves the wedding in another currency", async () => {
      await saveAnswering({ ...PROFILE, currency: "NZD" });
      expect(hasCachedRegistry("wed_1")).toBe(false);
      expect(hasCachedBudget("wed_1")).toBe(false);
    });

    it("is kept after a save in the same currency", async () => {
      await saveAnswering({ ...PROFILE, displayName: "Aisha & Benjamin" });
      expect(hasCachedRegistry("wed_1")).toBe(true);
      expect(hasCachedBudget("wed_1")).toBe(true);
    });

    it("is read again when a co-host moved the currency after the gift list was cached", async () => {
      const moved = { ...PROFILE, currency: "NZD" };
      await saveAnswering({ ...moved, displayName: "Aisha & Benjamin" }, moved);
      expect(hasCachedRegistry("wed_1")).toBe(false);
      expect(hasCachedBudget("wed_1")).toBe(false);
    });

    it("drops a budget read that went out before the currency changed", async () => {
      let land!: (snapshot: BudgetSnapshot) => void;
      const old = ensureBudgetLoaded(
        "wed_1",
        () => new Promise<BudgetSnapshot>((resolve) => (land = resolve)),
      );
      authFetchMock.mockResolvedValueOnce(json({ wedding: PROFILE }));
      render(() => (
        <SettingsPanel exportPage={EXPORT_PAGE} weddingId="wed_1" tier="gold" canManage />
      ));
      await waitFor(() => expect(screen.getByDisplayValue("Aisha & Ben")).toBeTruthy());
      authFetchMock.mockResolvedValueOnce(json({ wedding: { ...PROFILE, currency: "NZD" } }));
      fireEvent.click(screen.getByText("Save settings"));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
      land(NO_BUDGET);
      expect(await old).toBe(false);
      expect(hasCachedBudget("wed_1")).toBe(false);
    });
  });
});
