import { AuthContext } from "@osn/client/solid";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transport: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  returnTo: vi.fn(),
}));

vi.mock("../../src/lib/app-step-up-client", async () => {
  const { createAppStepUpClient } = await import("@osn/client");
  return {
    appStepUpClient: createAppStepUpClient({
      issuerUrl: "https://id.test",
      authFetch: (url: string, init?: RequestInit) => mocks.transport(url, init),
    }),
  };
});
vi.mock("../../src/components/StepUpSheet", () => ({
  default: (props: { onToken: (token: { token: string }) => void }) => {
    queueMicrotask(() => props.onToken({ token: "tok" }));
    return null;
  },
}));
vi.mock("../../src/lib/return-to", () => ({ returnTo: mocks.returnTo }));

import { ConfirmRequestPage } from "../../src/pages/ConfirmRequestPage";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const gone = () => new Response(JSON.stringify({ error: "not_found" }), { status: 404 });

function authValue() {
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    session: resource({ accessToken: "h.e30.s", idToken: null, expiresAt: 0, scopes: [] }),
    profiles: resource([]),
    activeProfileId: () => "usr_alice",
    pendingDeletion: () => false,
  };
}

function renderPage() {
  const history = createMemoryHistory();
  history.set({ value: "/confirm/req_1" });
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext.Provider value={authValue() as any}>
      <MemoryRouter history={history}>
        <Route path="/confirm/:requestId" component={ConfirmRequestPage} />
      </MemoryRouter>
    </AuthContext.Provider>
  ));
}

beforeEach(() => {
  mocks.transport.mockReset();
  mocks.returnTo.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("ConfirmRequestPage, a request that has ended", () => {
  it("says so when the read answers 404", async () => {
    mocks.transport.mockResolvedValue(gone());
    renderPage();
    expect(await screen.findByRole("heading", { name: "This request has ended" })).toBeTruthy();
    expect(screen.queryByText(/didn't load/)).toBeNull();
    expect(mocks.transport).toHaveBeenCalledOnce();
    expect(mocks.transport.mock.calls[0]![0]).toBe("https://id.test/step-up/requests/req_1");
  });

  it("says so when the confirm answers 404, and goes nowhere", async () => {
    mocks.transport.mockImplementation(async (url) =>
      url.endsWith("/confirm")
        ? gone()
        : json({ purpose: "cire_app_delete", return_host: "host.cireweddings.com" }),
    );
    renderPage();
    expect(await screen.findByText("host.cireweddings.com")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm it's you" }));

    expect(await screen.findByRole("heading", { name: "This request has ended" })).toBeTruthy();
    expect(mocks.transport.mock.calls.map(([url]) => url)).toEqual([
      "https://id.test/step-up/requests/req_1",
      "https://id.test/step-up/requests/req_1/confirm",
    ]);
    expect(mocks.returnTo).not.toHaveBeenCalled();
  });
});

describe("ConfirmRequestPage, a passkey still inside its hold", () => {
  const HOLD_ENDS_AT = 1_900_000_000;
  const confirmAnswers = (answer: () => Response) =>
    mocks.transport.mockImplementation(async (url) =>
      url.endsWith("/confirm")
        ? answer()
        : json({ purpose: "cire_app_delete", return_host: "host.cireweddings.com" }),
    );

  async function pressConfirm() {
    renderPage();
    expect(await screen.findByText("host.cireweddings.com")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm it's you" }));
    return screen.findByRole("alert");
  }

  it("says when the passkey can be used, and goes nowhere", async () => {
    confirmAnswers(() => json({ error: "passkey_held", hold_ends_at: HOLD_ENDS_AT }, 403));
    const line = await pressConfirm();
    const when = new Intl.DateTimeFormat(undefined, {
      dateStyle: "full",
      timeStyle: "short",
    }).format(HOLD_ENDS_AT * 1_000);
    expect(line.textContent).toBe(
      `Error: That passkey is less than 3 days old. Use an older one, or start again from Cire after ${when}.`,
    );
    expect(line.querySelector("time")?.getAttribute("datetime")).toBe(
      new Date(HOLD_ENDS_AT * 1_000).toISOString(),
    );
    expect(screen.getByRole("button", { name: "Confirm it's you" })).toBeTruthy();
    expect(mocks.returnTo).not.toHaveBeenCalled();
  });

  it("reads a held answer with no time as a confirmation it could not use", async () => {
    confirmAnswers(() => json({ error: "passkey_held" }, 403));
    const line = await pressConfirm();
    expect(line.textContent).toBe(
      "Error: Musubi couldn't use that confirmation. Confirm it's you again.",
    );
  });
});
