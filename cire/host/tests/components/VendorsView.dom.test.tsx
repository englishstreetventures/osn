import { epochMilliseconds } from "@shared/temporal/now";
import { resetToasts, toast, toasts } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VendorsView from "../../src/components/VendorsView";
import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import {
  __resetDirectoryCache,
  freshDirectoryPage,
  setFreshDirectoryPage,
} from "../../src/lib/directory-store";
import {
  __resetSettingsCache,
  patchBudgetTotal,
  setFreshSettings,
  type WeddingSettings,
} from "../../src/lib/settings-store";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import { NO_BUDGET } from "../test-support/vendor-budget-server";
import {
  openAddVendor,
  openVendor,
  sendNewVendor,
  vendorDetails,
} from "../test-support/vendor-page";

const authFetch = vi.fn();
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const redirectToLogin = vi.fn();
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => redirectToLogin(),
}));

const vendor = (over: Partial<VendorRow>): VendorRow => ({
  id: "ven_1",
  weddingId: "wed_1",
  directoryVendorId: null,
  name: "Florist",
  category: "florals",
  status: "researching",
  contactName: null,
  email: null,
  phone: null,
  notes: null,
  quotedMinor: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const settings = (currency: string): WeddingSettings => ({
  id: "wed_1",
  slug: "r-and-v",
  displayName: "R & V",
  weddingMonth: null,
  guestCountEstimate: null,
  currency,
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
});

afterEach(() => {
  resetToasts();
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  __resetVendorsCache();
  __resetBudgetCache();
  setCachedBudget("wed_1", NO_BUDGET);
  __resetDirectoryCache();
  __resetSettingsCache();
  setFreshSettings("wed_1", settings("AUD"));
  authFetch.mockReset();
  redirectToLogin.mockReset();
});

describe("VendorsView", () => {
  it("says there are no vendors only once the list is read", async () => {
    let answer: (res: Response) => void = () => {};
    authFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} canManage={true} />);
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("No vendors yet")).not.toBeInTheDocument();
    answer(new Response(JSON.stringify({ vendors: [] })));
    expect(await screen.findByText("No vendors yet")).toBeInTheDocument();
  });

  it("does not say there are no vendors when the list could not be read", async () => {
    authFetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
    render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} canManage={true} />);
    expect(await screen.findByText(/couldn't load your vendors/i)).toBeInTheDocument();
    expect(screen.queryByText("No vendors yet")).not.toBeInTheDocument();
  });

  it("hides the add-vendor form for a viewer (read-only)", async () => {
    setCachedVendors("wed_1", [vendor({ id: "a", name: "Caterer" })]);
    render(() => (
      <VendorsView weddingId="wed_1" currency="AUD" canEdit={false} canManage={false} />
    ));
    await screen.findByText("Caterer");
    expect(screen.queryByRole("button", { name: /add vendor/i })).not.toBeInTheDocument();
  });

  it("hides delete and status controls for a viewer", async () => {
    setCachedVendors("wed_1", [vendor({ id: "a", name: "Band" })]);
    render(() => (
      <VendorsView weddingId="wed_1" currency="AUD" canEdit={false} canManage={false} />
    ));
    await screen.findByText("Band");
    openVendor("Band");
    expect(vendorDetails()).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /list in directory/i })).not.toBeInTheDocument();
  });

  it("addresses mail to a vendor's whole email, whatever they wrote there", async () => {
    const written = "hello@bloom.example?bcc=else@bloom.example&body=Hi";
    setCachedVendors("wed_1", [
      vendor({ id: "a", name: "Bower", email: "hello+wed@bower.example" }),
      vendor({ id: "b", name: "Bloom", email: written }),
    ]);
    render(() => (
      <VendorsView weddingId="wed_1" currency="AUD" canEdit={false} canManage={false} />
    ));
    await screen.findByText("Bower");
    const mailTo = (email: string) =>
      new URL(screen.getByRole<HTMLAnchorElement>("link", { name: email }).href);
    openVendor("Bower");
    expect(decodeURIComponent(mailTo("hello+wed@bower.example").pathname)).toBe(
      "hello+wed@bower.example",
    );
    openVendor("Bloom");
    expect(mailTo(written).search).toBe("");
    expect(decodeURIComponent(mailTo(written).pathname)).toBe(written);
  });

  it("offers an editor the add form and 'List in directory'", async () => {
    setCachedVendors("wed_1", [vendor({ id: "a", name: "Venue Hall" })]);
    render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} canManage={true} />);
    await screen.findByText("Venue Hall");
    openVendor("Venue Hall");
    expect(screen.getByRole("button", { name: /add vendor/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /list.*directory/i })).toBeInTheDocument();
  });

  it("drops the cached directory page once a vendor is deleted", async () => {
    setFreshDirectoryPage("wed_1", { listings: [], total: 0 });
    setCachedVendors("wed_1", [vendor({ id: "a", name: "Band" })]);
    authFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} canManage={true} />);
    openVendor("Band");
    fireEvent.click(screen.getByRole("button", { name: "Delete Band" }));
    expect(freshDirectoryPage("wed_1")).not.toBeNull();
    toast.dismiss(toasts()[0]!.id);
    await waitFor(() => expect(freshDirectoryPage("wed_1")).toBeNull());
    expect(String(authFetch.mock.calls[0]![0])).toMatch(/\/vendors\/a$/);
  });

  it("adds a vendor (POST) and appends it to the cache", async () => {
    setCachedVendors("wed_1", []);
    authFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          vendor: vendor({
            id: "new_1",
            name: "DJ Beats",
            category: "music_entertainment",
            status: "contacted",
          }),
        }),
        { status: 200 },
      ),
    );
    render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} canManage={true} />);
    fireEvent.input(openAddVendor(), { target: { value: "DJ Beats" } });
    sendNewVendor();
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/vendors$/);
    expect(init.method).toBe("POST");
    expect(await screen.findByText("DJ Beats")).toBeInTheDocument();
  });

  it("opens the list-in-directory form when clicking 'List in directory'", async () => {
    setCachedVendors("wed_1", [vendor({ id: "a", name: "Cake Shop", email: "cake@example.com" })]);
    render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} canManage={true} />);
    await screen.findByText("Cake Shop");
    openVendor("Cake Shop");
    fireEvent.click(screen.getByRole("button", { name: /list.*directory/i }));
    expect(screen.getByRole("button", { name: /list \+ invite/i })).toBeInTheDocument();
    expect(screen.getByText(/vendor email.*claim invite/i)).toBeInTheDocument();
  });

  it("says the claim invite was emailed, and never shows a claim link", async () => {
    setCachedVendors("wed_1", [vendor({ id: "a", name: "Photo Studio" })]);
    authFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ directoryVendorId: "dv_1", invited: true }), {
        status: 200,
      }),
    );
    render(() => <VendorsView weddingId="wed_1" currency="AUD" canEdit={true} canManage={true} />);
    await screen.findByText("Photo Studio");
    openVendor("Photo Studio");
    fireEvent.click(screen.getByRole("button", { name: /list.*directory/i }));
    fireEvent.input(screen.getByLabelText(/vendor email.*claim invite/i), {
      target: { value: "studio@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /list \+ invite/i }));
    await waitFor(() =>
      expect(screen.getByText(/we emailed photo studio a link/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/studio@example\.com/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /copy/i })).not.toBeInTheDocument();
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toMatch(/\/list-in-directory$/);
    expect(init.method).toBe("POST");
  });

  describe("the quote, in the wedding's currency", () => {
    const answerWith = (moved: string | Error) =>
      authFetch.mockImplementation(async (url: unknown, init?: RequestInit) => {
        if (String(url).endsWith("/settings")) {
          if (moved instanceof Error) throw moved;
          return new Response(JSON.stringify({ wedding: settings(moved) }));
        }
        const { name, quotedMinor } = JSON.parse(String(init!.body));
        return new Response(JSON.stringify({ vendor: vendor({ id: "new_1", name, quotedMinor }) }));
      });
    const added = () =>
      authFetch.mock.calls
        .filter(([, init]) => init?.method === "POST")
        .map(([, init]) => JSON.parse(init.body).quotedMinor);
    const open = async (currency: string | null) => {
      setCachedVendors("wed_1", []);
      render(() => (
        <VendorsView weddingId="wed_1" currency={currency} canEdit={true} canManage={true} />
      ));
      fireEvent.input(openAddVendor(), { target: { value: "Band" } });
      return screen.getByLabelText<HTMLInputElement>(/^quote/i);
    };
    const add = sendNewVendor;

    it.each([
      { currency: "JPY", typed: "50000", minor: 50_000, shown: /^(¥|JPY\s)50,000$/ },
      { currency: "KWD", typed: "1.5", minor: 1500, shown: /KWD\s1\.500/ },
      { currency: "AUD", typed: "1250.50", minor: 125_050, shown: /\$1,250\.50/ },
    ])(
      "stores $typed $currency as $minor and shows it in full",
      async ({ currency, typed, minor, shown }) => {
        setFreshSettings("wed_1", settings(currency));
        answerWith(currency);
        const quote = await open(currency);
        expect(quote).toHaveAttribute("step", "any");
        fireEvent.input(quote, { target: { value: typed } });
        add();
        await waitFor(() => expect(within(vendorDetails()).getByText(shown)).toBeInTheDocument());
        expect(added()).toEqual([minor]);
      },
    );

    it("says why an amount below the smallest unit was refused, and sends nothing", async () => {
      setFreshSettings("wed_1", settings("JPY"));
      answerWith("JPY");
      fireEvent.input(await open("JPY"), { target: { value: "0.4" } });
      add();
      expect(
        await screen.findByText(/^Amounts between 0 and (¥|JPY\s)1 are not allowed\.$/),
      ).toBeInTheDocument();
      expect(authFetch).not.toHaveBeenCalled();
    });

    it("says a negative amount must be positive, and sends nothing", async () => {
      answerWith("AUD");
      fireEvent.input(await open("AUD"), { target: { value: "-5" } });
      fireEvent.submit(screen.getByLabelText("Vendor name").closest("form")!);
      expect(await screen.findByText("Quote must be a positive amount.")).toBeInTheDocument();
      expect(authFetch).not.toHaveBeenCalled();
    });

    it("takes no quote and draws none until the currency is known, and still adds a vendor", async () => {
      answerWith("AUD");
      const quote = await open(null);
      expect(quote).toBeDisabled();
      add();
      expect(await screen.findByText("Band")).toBeInTheDocument();
      expect(added()).toEqual([null]);

      cleanup();
      setCachedVendors("wed_1", [vendor({ name: "Quoted", quotedMinor: 480_000 })]);
      render(() => <VendorsView weddingId="wed_1" currency={null} canEdit={false} />);
      expect((await screen.findByText("Quoted")).closest("li")).not.toHaveTextContent(/480|4,800/);
    });

    it("refuses a quote typed before a co-host changed the currency, and keeps the fields", async () => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: epochMilliseconds() + 2 * 60_000 });
      answerWith("JPY");
      const quote = await open("AUD");
      fireEvent.input(quote, { target: { value: "500" } });
      add();
      expect(
        await screen.findByText(
          "Your wedding's currency is now JPY. Check the quote, then add the vendor.",
        ),
      ).toBeInTheDocument();
      expect(added()).toEqual([]);
      expect(quote).toHaveValue(500);
      expect(screen.getByLabelText("Vendor name")).toHaveValue("Band");
    });

    it("refuses a quote when the field's currency changed under it, then takes it once checked", async () => {
      setFreshSettings("wed_1", settings("AUD"));
      answerWith("JPY");
      setCachedVendors("wed_1", []);
      const [currency, setCurrency] = createSignal("AUD");
      render(() => <VendorsView weddingId="wed_1" currency={currency()} canEdit={true} />);
      fireEvent.input(openAddVendor(), { target: { value: "Band" } });
      const quote = screen.getByLabelText(/^quote/i);
      expect(quote).toHaveAccessibleName(/AUD/);
      fireEvent.input(quote, { target: { value: "50" } });

      setFreshSettings("wed_1", settings("JPY"));
      setCurrency("JPY");
      flush();
      expect(quote).toHaveAccessibleName(/JPY/);
      fireEvent.input(quote, { target: { value: "500" } });
      add();
      expect(await screen.findByText(/currency is now JPY/)).toBeInTheDocument();
      expect(added()).toEqual([]);

      add();
      expect(await screen.findByText("Band")).toBeInTheDocument();
      expect(added()).toEqual([500]);
    });

    const holdSettings = () => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: epochMilliseconds() + 2 * 60_000 });
      let answerSettings: (res: Response) => void = () => {};
      const settingsRead = new Promise<Response>((resolve) => {
        answerSettings = resolve;
      });
      answerWith("AUD");
      const answer = authFetch.getMockImplementation()!;
      authFetch.mockImplementation((input, init) =>
        String(input).endsWith("/settings") ? settingsRead : answer(input, init),
      );
      return (res: Response) => answerSettings(res);
    };

    it("sends what was there at the press, and keeps what was typed while it checked", async () => {
      const answerSettings = holdSettings();
      const quote = await open("AUD");
      const name = screen.getByLabelText("Vendor name");
      fireEvent.input(quote, { target: { value: "500" } });
      add();
      await screen.findByRole("button", { name: "Adding…" });
      fireEvent.input(name, { target: { value: "Second band" } });
      fireEvent.input(quote, { target: { value: "750" } });
      answerSettings(new Response(JSON.stringify({ wedding: settings("AUD") })));
      expect(await screen.findByText("Band")).toBeInTheDocument();
      const [, init] = authFetch.mock.calls.find(([, sent]) => sent?.method === "POST")!;
      expect(JSON.parse(init.body)).toMatchObject({ name: "Band", quotedMinor: 50_000 });
      expect(name).toHaveValue("Second band");
      expect(quote).toHaveValue(750);
      expect(screen.getByLabelText("Vendor name")).toHaveValue("Second band");
      expect(screen.getByLabelText(/^quote/i)).toHaveValue(750);
    });

    it("sends no quote when the currency it read was dropped, and keeps the fields", async () => {
      const answerSettings = holdSettings();
      const quote = await open("AUD");
      fireEvent.input(quote, { target: { value: "500" } });
      add();
      await screen.findByRole("button", { name: "Adding…" });
      patchBudgetTotal("wed_1", 1);
      answerSettings(new Response(JSON.stringify({ wedding: settings("AUD") })));
      expect(
        await screen.findByText("Couldn't check your wedding's currency. Try again."),
      ).toBeInTheDocument();
      expect(added()).toEqual([]);
      expect(quote).toHaveValue(500);
      expect(screen.getByLabelText("Vendor name")).toHaveValue("Band");
    });

    it("goes to sign in when the session ends while it checks the currency", async () => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: epochMilliseconds() + 2 * 60_000 });
      answerWith(
        Object.assign(new Error("boom"), {
          toString: () => "(FiberFailure) AuthExpiredError: session gone",
        }),
      );
      fireEvent.input(await open("AUD"), { target: { value: "500" } });
      add();
      await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
      await screen.findByRole("button", { name: "Add to your vendors" });
      expect(added()).toEqual([]);
      expect(screen.queryByText(/couldn't check your wedding's currency/i)).not.toBeInTheDocument();
    });

    it("shows that it is adding while it checks the currency, and takes no second press", async () => {
      const answerSettings = holdSettings();
      fireEvent.input(await open("AUD"), { target: { value: "500" } });
      add();
      const button = await screen.findByRole("button", { name: "Adding…" });
      expect(button).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(button);
      answerSettings(new Response(JSON.stringify({ wedding: settings("AUD") })));
      expect(await screen.findByText("Band")).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(added()).toEqual([50_000]);
    });

    it("opens the vendor it added, and is empty the next time it is opened", async () => {
      setFreshSettings("wed_1", settings("JPY"));
      answerWith("JPY");
      const quote = await open("JPY");
      fireEvent.input(quote, { target: { value: "0.4" } });
      add();
      expect(await screen.findByText(/are not allowed/)).toBeInTheDocument();
      fireEvent.input(quote, { target: { value: "400" } });
      add();
      await waitFor(() => expect(vendorDetails()).toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Band" })).toHaveAttribute("aria-expanded", "true");
      expect(openAddVendor()).toHaveValue("");
      expect(screen.getByLabelText(/^quote/i)).toHaveValue(null);
      expect(screen.queryByText(/are not allowed/)).not.toBeInTheDocument();
    });

    it("sends no quote when it cannot check an old currency, and keeps the fields", async () => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: epochMilliseconds() + 2 * 60_000 });
      answerWith(new Error("down"));
      const quote = await open("AUD");
      fireEvent.input(quote, { target: { value: "500" } });
      add();
      expect(
        await screen.findByText("Couldn't check your wedding's currency. Try again."),
      ).toBeInTheDocument();
      expect(added()).toEqual([]);
      expect(quote).toHaveValue(500);
    });

    it("does not read the settings again for a vendor with no quote", async () => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: epochMilliseconds() + 2 * 60_000 });
      answerWith("JPY");
      await open("AUD");
      add();
      expect(await screen.findByText("Band")).toBeInTheDocument();
      expect(authFetch).toHaveBeenCalledTimes(1);
    });
  });
});
