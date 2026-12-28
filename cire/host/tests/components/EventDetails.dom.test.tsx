import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import EventDetails from "../../src/components/EventDetails";
import { eventRow } from "../test-support/event-server";

const RECEPTION = eventRow({
  id: "evt_1",
  name: "Reception",
  startAt: "2026-09-19T18:00:00+10:00",
  endAt: "2026-09-19T23:00:00+10:00",
});

const draw = (over: Partial<typeof RECEPTION>) =>
  render(() => <EventDetails event={{ ...RECEPTION, ...over }} />);

const under = (label: string) => screen.getByText(label).nextElementSibling;

afterEach(cleanup);

describe("EventDetails", () => {
  it("paints a swatch's colour and never loads an image from it", () => {
    draw({
      dressCodePalette: [
        { name: "Sage", color: "#9caf88" },
        { name: "Beacon", color: "url(https://attacker.example/p.gif)" },
      ],
    });
    const dot = (name: string) =>
      screen.getByText(name).closest("li")!.querySelector<HTMLElement>("[aria-hidden]")!;
    expect(dot("Sage").style.backgroundColor).toBe("#9caf88");
    expect(dot("Beacon").style.backgroundColor).toBe("");
    for (const name of ["Sage", "Beacon"]) {
      expect(dot(name).getAttribute("style") ?? "").not.toContain("url(");
    }
  });

  it("shows the venue's name and the description with its line breaks", () => {
    draw({
      venueName: "The Glasshouse",
      address: "124 Sample Avenue",
      description: "Dinner at 7.\nDancing after.",
    });
    expect(under("Venue")).toHaveTextContent("The Glasshouse");
    expect(under("Address")).toHaveTextContent("124 Sample Avenue");
    expect(under("Description")?.textContent).toBe("Dinner at 7.\nDancing after.");
  });

  it("lists the run of show in the guests' order, marking an item after midnight", () => {
    draw({
      runOfShow: [
        { time: "00:30", label: "Carriages" },
        { time: "21:00", label: "Speeches" },
        { time: "18:00", label: "Canapés" },
      ],
    });
    expect(under("Run of show")?.textContent).toBe(
      "6:00 pm  Canapés\n9:00 pm  Speeches\n12:30 am  Carriages (after midnight)",
    );
  });

  it("shows the guest policy's presets and note, one to a line", () => {
    draw({
      childrenPolicy: "adults_only",
      plusOnePolicy: "by_invitation",
      guestPolicyNote: "Babes in arms are welcome.",
    });
    expect(under("Guest policy")?.textContent).toBe(
      "Adults only\nPlus-ones by invitation\nBabes in arms are welcome.",
    );
  });

  it("shows no Venue row for an event without a name, from an API that sends none", () => {
    draw({ venueName: undefined, address: "124 Sample Avenue" });
    expect(screen.getByText("124 Sample Avenue")).toBeInTheDocument();
    expect(screen.queryByText("Venue")).toBeNull();
  });

  it("names the day an event ends on when it is another one, and the zone its times are in", () => {
    draw({ endAt: "2026-09-20T01:00:00+10:00" });
    expect(under("When")).toHaveTextContent(
      "Saturday 19 September, 6 pm to Sunday 20 September, 1 am",
    );
    expect(under("Time zone")).toHaveTextContent("Australia/Sydney (AEST)");
  });

  it("says No date yet for a start with no real day", () => {
    draw({ startAt: "soon", endAt: "" });
    expect(under("When")).toHaveTextContent(/^No date yet$/);
  });

  it.each([
    { venueName: "The Terrace" },
    { address: "9 Harbour Street" },
    { description: "Doors at six." },
    { dressCodeDescription: "Garden party" },
    { dressCodePalette: [{ name: "Sage", color: "#9caf88" }] },
    { gettingThere: "Park on Chapel Street." },
    { runOfShow: [{ time: "18:30", label: "Speeches" }] },
    { childrenPolicy: "adults_only" as const },
    { mapsUrl: "https://maps.example/x" },
    { pinterestUrl: "https://pinterest.example/y" },
  ])("does not say there are no other details beside %o", (over) => {
    draw(over);
    expect(screen.queryByText(/No other details yet/)).toBeNull();
  });

  it("says so where nothing but the time is filled in", () => {
    draw({});
    expect(under("When")).toHaveTextContent("Saturday 19 September, 6 pm to 11 pm");
    expect(screen.getByText(/No other details yet/)).toBeInTheDocument();
  });

  it.each([
    [
      "a map and a moodboard",
      "https://maps.example/x",
      "https://pinterest.example/y",
      ["Maps", "Pinterest"],
    ],
    ["a map alone", "https://maps.example/x", null, ["Maps"]],
    ["a moodboard alone", null, "https://pinterest.example/y", ["Pinterest"]],
  ])("links %s as pills that open a new tab and say so", (_l, mapsUrl, pinterestUrl, words) => {
    draw({ mapsUrl, pinterestUrl });
    const href = { Maps: "https://maps.example/x", Pinterest: "https://pinterest.example/y" };
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(
      words.map((w) => href[w as keyof typeof href]),
    );
    for (const [i, word] of words.entries()) {
      expect(screen.getByRole("link", { name: `${word} for Reception (opens in a new tab)` })).toBe(
        links[i],
      );
      expect(links[i]).toHaveAttribute("target", "_blank");
    }
  });
});
