import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
const { downloadBlob } = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock("../../src/lib/download", () => ({ downloadBlob }));

import { CsvExportButton } from "../../src/components/CsvExportButton";
import { authFetchMock, resetOrganiserMocks, toastError } from "../test-support/mocks";

beforeEach(() => {
  resetOrganiserMocks();
  downloadBlob.mockReset();
});
afterEach(() => cleanup());

async function refused(status: number) {
  authFetchMock.mockResolvedValueOnce(new Response("{}", { status }));
  render(() => <CsvExportButton weddingId="wed_a" kind="guests" />);
  fireEvent.click(screen.getByRole("button", { name: "Download guests CSV" }));
  await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
  expect(downloadBlob).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Download guests CSV" }).hasAttribute("aria-disabled"),
    ).toBe(false),
  );
}

describe("CsvExportButton, a refused download", () => {
  it("says to wait a minute when the rate limit refuses it", async () => {
    await refused(429);
    expect(toastError).toHaveBeenCalledWith("Too many downloads. Wait a minute and try again.");
  });

  it("says it failed for any other refusal", async () => {
    await refused(500);
    expect(toastError).toHaveBeenCalledWith("Guest list export failed. Try again.");
  });
});
