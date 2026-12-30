import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { aPackage, api, resetApi, stored } from "../test-support/listing-api";

vi.mock("@shared/rp-auth/solid", async () => {
  const { listingFetch: authFetch } = await import("../test-support/listing-api");
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: vi.fn() }));

beforeEach(resetApi);
afterEach(cleanup);

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const heard = () =>
  screen.getByRole("group", { name: "Packages" }).querySelector<HTMLElement>('[role="status"]')
    ?.textContent;

it("reads out a package removed by its name or its place, and a move after it", async () => {
  api.listing = stored({
    packages: ["Day hire", "Half day", "Evening"].map((name) => aPackage({ name })),
  });
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
  await screen.findByRole("button", { name: "Remove Half day" });

  press("Remove Half day");
  await waitFor(() => expect(heard()).toBe("Half day removed. 2 left."));
  press("Move Day hire down");
  await waitFor(() => expect(heard()).toBe("Day hire moved to position 2 of 2."));
  fireEvent.input(screen.getAllByRole("textbox", { name: /^Package name/ })[1]!, {
    target: { value: "" },
  });
  press("Remove package 2");
  await waitFor(() => expect(heard()).toBe("Package 2 removed. 1 left."));
  press("Remove Evening");
  await waitFor(() => expect(heard()).toBe("Evening removed. None left."));
});
