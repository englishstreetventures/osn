import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { api, resetApi, stored } from "../test-support/listing-api";

const listed = vi.hoisted(() => vi.spyOn(Intl, "supportedValuesOf"));

vi.mock("@shared/rp-auth/solid", async () => {
  const { listingFetch: authFetch } = await import("../test-support/listing-api");
  return { useAuth: () => ({ authFetch }) };
});

beforeEach(resetApi);
afterEach(cleanup);

const open = () =>
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
const add = async () => fireEvent.click(await screen.findByRole("button", { name: "Add package" }));

it("names the currencies at the first package shown, once", async () => {
  api.listing = stored();
  open();
  await screen.findByRole("button", { name: "Add package" });
  expect(listed).not.toHaveBeenCalled();

  await add();
  const currencies = await screen.findByRole("combobox", { name: "Prices in" });
  expect(currencies).toHaveTextContent("NZD New Zealand Dollar");
  await waitFor(() => expect(listed).toHaveBeenCalledOnce());

  cleanup();
  open();
  await add();
  await screen.findByRole("combobox", { name: "Prices in" });
  expect(listed).toHaveBeenCalledOnce();
});
