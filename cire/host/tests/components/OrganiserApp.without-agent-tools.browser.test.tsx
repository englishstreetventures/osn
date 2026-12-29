import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

const left = vi.hoisted(() => vi.fn());

vi.mock("@shared/toast", () => ({
  Toaster: () => null,
  toast: { success: () => {}, error: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api")),
  redirectToLogin: () => {},
  signOutToLogin: async (logout: () => Promise<void>) => {
    await logout();
    left();
  },
}));
vi.mock("../../src/lib/realtime", () => ({
  weddingTopicUrl: () => null,
  reportRealtimeFallback: () => {},
}));
vi.mock("../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: { weddingId: string }) => {
    const node = document.createElement("div");
    node.dataset.testid = "module-shell";
    node.textContent = props.weddingId;
    return node;
  },
}));

import OrganiserApp from "../../src/components/OrganiserApp";
import { startOrganiserServer } from "../test-support/organiser-server";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", window.location.pathname + window.location.search);
});

it("opens a wedding and signs out in a browser with neither entry point", async () => {
  expect("modelContext" in document).toBe(false);
  expect("modelContext" in navigator).toBe(false);
  const failures: unknown[] = [];
  const failed = (event: ErrorEvent | PromiseRejectionEvent) => failures.push(event);
  window.addEventListener("error", failed);
  window.addEventListener("unhandledrejection", failed);
  const server = startOrganiserServer();
  history.replaceState(null, "", "#/w/wed_a");

  render(() => <OrganiserApp />);
  await waitFor(() => expect(screen.getByTestId("module-shell").textContent).toBe("wed_a"));
  expect(server.asked).toEqual(["GET /api/auth/session", "GET /api/organiser/weddings"]);
  fireEvent.pointerDown(screen.getByRole("button", { name: /account menu/i }), { button: 0 });
  fireEvent.click(await screen.findByText(/Sign out/i));
  await waitFor(() => expect(left).toHaveBeenCalled());

  window.removeEventListener("error", failed);
  window.removeEventListener("unhandledrejection", failed);
  expect(failures).toEqual([]);
});
