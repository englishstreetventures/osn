import { cityFiles } from "@cire/places/cities";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import CityField from "../../src/components/CityField";
import { __resetCityFiles } from "../../src/lib/city-search";
import type { PickedCity } from "../../src/lib/event-place";
import type { EventPlace } from "../../src/lib/place-names";
import { deferred } from "../test-support/deferred";
import { pictureEach, pictureViewport, settle } from "../test-support/picture-each";

const FILES = cityFiles(
  [
    "Jaipur\tIN\tRajasthan\tAsia/Kolkata",
    "Jaisalmer\tIN\tRajasthan\tAsia/Kolkata",
    "Melbourne\tAU\tVictoria\tAustralia/Melbourne",
    "Raipur\tIN\tChhattisgarh\tAsia/Kolkata",
    "Raipur\tIN\tUttarakhand\tAsia/Kolkata",
    "Richmond\tAU\tVictoria\tAustralia/Melbourne",
    "Richmond\tAU\tNew South Wales\tAustralia/Sydney",
    "Richmond\tGB\tEngland\tEurope/London",
    "Richmond Hill\tCA\tOntario\tAmerica/Toronto",
    "Mount Vernon\tUS\tIndiana\tAmerica/Indiana/Indianapolis",
    "Mount Vernon\tUS\tIndiana\tAmerica/Chicago",
    "Bali\tID\tBali\tAsia/Makassar",
    "United Townships of Dysart, Dudley, Harcourt, Guilford, Harburn, Bruton, Havelock, Eyre and Clyde\tCA\tOntario\tAmerica/Toronto",
    "Universitäts- und Hansestadt Greifswald\tDE\tMecklenburg-Vorpommern\tEurope/Berlin",
    "Unión Agropecuarios Lázaro Cárdenas del Norte\tMX\tNuevo León\tAmerica/Monterrey",
  ].join("\n"),
);

const FAILED = "Could not load the list of towns.";
const TYPE_MORE = "Type the first letters of a town.";
const NONE = "No town of that name. Try the nearest one.";

const NO_TOWNS = JSON.stringify({ z: [], r: [], c: [] });

const fileOf = (key: string) =>
  new Response(FILES.get(key) ?? NO_TOWNS, { headers: { "Content-Type": "application/json" } });

const holdFiles = () => {
  const gate = deferred<void>();
  answer.mockImplementation(async (key) => {
    await gate.promise;
    return fileOf(key);
  });
  return () => gate.resolve();
};

const dashboard = () =>
  new Response("<!doctype html><title>Host portal</title>", {
    headers: { "Content-Type": "text/html" },
  });

const answer = vi.fn<(key: string, init?: RequestInit) => Response | Promise<Response>>();
const picked = vi.fn<(city: PickedCity | null) => void>();
const unmatched = vi.fn<(text: string | null) => void>();

function Form(props: { start?: EventPlace }) {
  const [place, setPlace] = createSignal<EventPlace | null>(props.start ?? null);
  return (
    <div class="mx-auto flex max-w-md flex-col gap-5 p-6">
      <CityField
        label="City"
        value={place()}
        onChange={(city) => {
          picked(city);
          setPlace(city && { city: city.city, country: city.country });
        }}
        onPutBack={() => setPlace(props.start ?? null)}
        onUnmatched={unmatched}
      />
      <button type="button" class="mt-96">
        Elsewhere
      </button>
    </div>
  );
}

const input = () => screen.getByRole<HTMLInputElement>("combobox", { name: "City" });
const rows = () => screen.queryAllByRole("option").map((row) => row.textContent);
const chosenRows = () =>
  screen.queryAllByRole("option", { selected: true }).map((row) => row.textContent);
const asked = () => answer.mock.calls.map(([key]) => key);
const leave = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
};
const alertWith = (words: string) =>
  waitFor(() => {
    const said = screen.queryAllByRole("alert").map((one) => one.textContent);
    expect(said).toEqual([expect.stringContaining(words)]);
  });

describe("the city of an event", () => {
  beforeEach(async () => {
    await page.viewport(600, 800);
    __resetCityFiles();
    answer.mockImplementation(fileOf);
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      const key = /^\/cities\/(\w+)\.json$/.exec(String(url))?.[1];
      return key === undefined ? real(url, init) : answer(key, init);
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    answer.mockReset();
    picked.mockReset();
    unmatched.mockReset();
    delete document.documentElement.dataset.theme;
  });

  it("takes the town Enter is pressed on, when its rows came late", async () => {
    const land = holdFiles();
    render(() => <Form />);
    await userEvent.type(input(), "jai");
    expect(await screen.findByText(TYPE_MORE)).toBeTruthy();
    expect(screen.queryByText(NONE)).toBeNull();
    land();
    await waitFor(() =>
      expect(rows()).toEqual(["Jaipur, Rajasthan, India", "Jaisalmer, Rajasthan, India"]),
    );
    await userEvent.keyboard("{Enter}");
    expect(input().value).toBe("Jaipur, India");
    expect(picked.mock.calls).toEqual([[{ city: "Jaipur", country: "IN", zone: "Asia/Kolkata" }]]);
    expect(asked()).toEqual(["j_", "ja"]);
  });

  it("takes a town typed whole and left before its rows, once they land", async () => {
    const land = holdFiles();
    render(() => <Form />);
    await userEvent.type(input(), "jaipur");
    await leave();
    expect(unmatched).toHaveBeenLastCalledWith("jaipur");
    land();
    await waitFor(() => expect(input().value).toBe("Jaipur, India"));
    expect(picked.mock.calls).toEqual([[{ city: "Jaipur", country: "IN", zone: "Asia/Kolkata" }]]);
    expect(unmatched).toHaveBeenLastCalledWith(null);
  });

  it("offers no town of an earlier text that lands after a later one", async () => {
    const slow = deferred<Response>();
    answer.mockImplementation((key) => (key === "ja" ? slow.promise : fileOf(key)));
    render(() => <Form />);
    await userEvent.fill(input(), "ja");
    await userEvent.fill(input(), "me");
    await waitFor(() => expect(rows()).toEqual(["Melbourne, Victoria, Australia"]));
    const late = fileOf("ja");
    const read = vi.spyOn(late, "json");
    slow.resolve(late);
    await waitFor(() => expect(read).toHaveResolved());
    await new Promise(requestAnimationFrame);
    expect(rows()).toEqual(["Melbourne, Victoria, Australia"]);
  });

  it.each([
    ["part of a name", "jaipu"],
    ["the name of two towns", "raipur"],
  ])("takes nothing when it is left with %s", async (_what, typed) => {
    render(() => <Form />);
    await userEvent.type(input(), typed);
    await screen.findAllByRole("option");
    await leave();
    expect(input().value).toBe(typed);
    expect(picked).not.toHaveBeenCalled();
    expect(unmatched).toHaveBeenLastCalledWith(typed);
  });

  it("tells two towns of one name apart, and shows which one was picked", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "richmond, au");
    const both = ["Richmond, Victoria, Australia", "Richmond, New South Wales, Australia"];
    await waitFor(() => expect(rows()).toEqual(both));
    await userEvent.click(screen.getByRole("option", { name: both[1] }));
    expect(input().value).toBe("Richmond, Australia");
    expect(picked).toHaveBeenLastCalledWith({
      city: "Richmond",
      country: "AU",
      zone: "Australia/Sydney",
    });
    await userEvent.fill(input(), "richmond, au");
    await waitFor(() => expect(chosenRows()).toEqual([both[1]]));
    await userEvent.click(screen.getByRole("option", { name: both[0] }));
    expect(picked).toHaveBeenLastCalledWith({
      city: "Richmond",
      country: "AU",
      zone: "Australia/Melbourne",
    });
    expect(input().value).toBe("Richmond, Australia");
    await userEvent.fill(input(), "richmond, au");
    await waitFor(() => expect(chosenRows()).toEqual([both[0]]));
  });

  it("adds the clock to two towns that share a region too", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "mount v");
    await waitFor(() =>
      expect(rows()).toEqual([
        "Mount Vernon, Indiana, United States (Indianapolis time)",
        "Mount Vernon, Indiana, United States (Chicago time)",
      ]),
    );
    await userEvent.fill(input(), "bali");
    await waitFor(() => expect(rows()).toEqual(["Bali, Indonesia"]));
  });

  it.each([
    ["the dashboard's page", dashboard],
    ["a 503", () => new Response("Busy", { status: 503 })],
  ])("says the list did not load on %s, and finds the town on Try again", async (_what, bad) => {
    answer.mockImplementation(bad);
    render(() => <Form />);
    await userEvent.fill(input(), "ja");
    await alertWith(FAILED);
    expect(screen.queryByText(NONE)).toBeNull();
    const described = input().getAttribute("aria-describedby")!.split(" ");
    expect(described.map((id) => document.getElementById(id)?.textContent)).toContainEqual(
      expect.stringContaining(FAILED),
    );
    await leave();
    answer.mockReset();
    answer.mockImplementation(fileOf);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(rows()).toEqual(["Jaipur, Rajasthan, India", "Jaisalmer, Rajasthan, India"]),
    );
    expect(answer.mock.calls).toEqual([["ja", { cache: "reload" }]]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(input());
    await userEvent.keyboard("{Enter}");
    expect(input().value).toBe("Jaipur, India");
  });

  it("keeps Try again in view and says once that the list did not load, each time", async () => {
    answer.mockImplementation(() => new Response("Busy", { status: 503 }));
    render(() => <Form />);
    await userEvent.fill(input(), "ja");
    const asksAgain = async () => {
      await alertWith(FAILED);
      expect(document.activeElement).toBe(input());
      expect(screen.getAllByText(FAILED)).toHaveLength(1);
      const button = screen.getByRole("button", { name: "Try again" });
      const { left, top, width, height } = button.getBoundingClientRect();
      expect(document.elementFromPoint(left + width / 2, top + height / 2)).toBe(button);
      return button;
    };
    await userEvent.click(await asksAgain());
    await waitFor(() => expect(asked()).toEqual(["ja", "ja"]));
    const again = await asksAgain();
    answer.mockImplementation(fileOf);
    await userEvent.click(again);
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks again for a file that failed at the next letter, and once for each text", async () => {
    answer.mockImplementation(dashboard);
    render(() => <Form />);
    await userEvent.fill(input(), "ja");
    await alertWith(FAILED);
    await leave();
    expect(asked()).toEqual(["ja"]);
    answer.mockImplementation(fileOf);
    await userEvent.fill(input(), "jai");
    await waitFor(() =>
      expect(rows()).toEqual(["Jaipur, Rajasthan, India", "Jaisalmer, Rajasthan, India"]),
    );
    expect(answer.mock.calls).toEqual([
      ["ja", undefined],
      ["ja", { cache: "reload" }],
    ]);
  });

  it("takes no town once the field has gone", async () => {
    const land = holdFiles();
    const { unmount } = render(() => <Form />);
    await userEvent.type(input(), "jaipur");
    await leave();
    const files = asked().length;
    expect(files).toBeGreaterThan(0);
    const read = vi.spyOn(Response.prototype, "json");
    unmount();
    land();
    await waitFor(() => expect(read).toHaveResolvedTimes(files));
    read.mockRestore();
    await new Promise(requestAnimationFrame);
    expect(picked).not.toHaveBeenCalled();
  });

  it("asks for no file for letters no town starts with", async () => {
    render(() => <Form />);
    await userEvent.fill(input(), "zx");
    expect(await screen.findByText(NONE)).toBeTruthy();
    expect(asked()).toEqual([]);
  });

  it("puts the city back on Escape", async () => {
    render(() => <Form start={{ city: "Jaipur", country: "IN" }} />);
    expect(input().value).toBe("Jaipur, India");
    await userEvent.fill(input(), "me");
    await screen.findAllByRole("option");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(input().value).toBe("Jaipur, India"));
    expect(picked).not.toHaveBeenCalled();
    expect(unmatched).toHaveBeenLastCalledWith(null);
  });

  it("wraps its longest rows in a narrow phone's window, in both themes", async () => {
    await page.viewport(320, 640);
    render(() => <Form />);
    await userEvent.type(input(), "un");
    const list = await screen.findByRole("listbox");
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    for (const theme of ["light", "dark"]) {
      document.documentElement.dataset.theme = theme;
      await settle();
      await pictureViewport(
        `../../../../test-artifacts/event-city/city-field-longest-rows-320-${theme}.png`,
      );
    }
  });

  it("is drawn over what follows it, in both themes", async () => {
    render(() => <Form />);
    await userEvent.type(input(), "richmond");
    await waitFor(() => expect(rows()).toHaveLength(4));
    await pictureEach("city-field-list-open", {
      dir: "../../../../test-artifacts/event-city",
      setTheme: (theme) => {
        document.documentElement.dataset.theme = theme;
      },
    });
  });
});
