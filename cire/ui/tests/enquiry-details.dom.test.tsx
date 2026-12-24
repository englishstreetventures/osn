import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it } from "vitest";

import EnquiryDetails from "../src/enquiry-details";

afterEach(cleanup);

it("names each detail for a screen reader, and draws nothing for one left out", () => {
  render(() => (
    <EnquiryDetails
      details={{
        events: [{ date: "2027-03-06", name: "Garden Ceremony" }, { date: "2027-03-07" }],
        guestCount: 120,
      }}
    />
  ));
  expect(screen.getAllByRole("term").map((el) => el.textContent)).toEqual(["Events", "Guests"]);
  expect(screen.getAllByRole("definition").map((el) => el.textContent)).toEqual([
    "Garden Ceremony on Sat, 6 Mar 2027",
    "Sun, 7 Mar 2027",
    "About 120",
  ]);
});

it("draws no empty list when nothing was sent", () => {
  const { container } = render(() => <EnquiryDetails details={{}} />);
  expect(container.querySelector("dl")).toBeNull();
});
