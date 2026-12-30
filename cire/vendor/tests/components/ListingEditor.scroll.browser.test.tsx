import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { listingFetch: authFetch } = await import("../test-support/listing-api");
  return { useAuth: () => ({ authFetch }) };
});

import ListingEditor from "../../src/components/ListingEditor";
import { useFallbackFonts } from "../test-support/fonts";
import { api, resetApi, stored } from "../test-support/listing-api";

const DELETED_FIRST = /^Someone at your organisation had already deleted this listing/;

beforeEach(resetApi);
afterEach(cleanup);

it("keeps the words in view when a colleague deleted the listing first, with focus on its name", async () => {
  useFallbackFonts();
  await page.viewport(390, 700);
  api.listing = stored();
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
  await userEvent.click(await screen.findByRole("button", { name: "Delete listing" }));
  await screen.findByRole("heading", { name: "Delete this listing?" });
  api.listing = null;
  await userEvent.click(screen.getByRole("button", { name: "Delete listing" }));

  const words = await screen.findByText(DELETED_FIRST);
  const name = screen.getByRole("heading", { name: "Rosewood" });
  await waitFor(() => expect(document.activeElement).toBe(name));
  const { top, bottom } = words.getBoundingClientRect();
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(name.getBoundingClientRect().bottom).toBeLessThan(0);
});
