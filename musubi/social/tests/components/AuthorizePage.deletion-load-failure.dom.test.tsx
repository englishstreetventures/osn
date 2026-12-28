import { AuthContext } from "@osn/client/solid";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getContext: vi.fn(),
  submitDecision: vi.fn(),
  decline: vi.fn(),
}));

vi.mock("../../src/lib/authorize", () => ({ authorizeClient: mocks }));
vi.mock("../../src/components/AuthorizeDeletionWindow", () => {
  throw new Error("the screen's chunk did not load");
});

import { AuthorizePage } from "../../src/pages/AuthorizePage";

const REQUEST_ID = "oar_0123456789ab";

let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  assign = vi.fn();
  vi.stubGlobal("location", {
    assign,
    href: "http://localhost/authorize",
    origin: "http://localhost",
  });
  mocks.getContext.mockResolvedValue({
    client: {
      clientId: "cli_abc",
      name: "Cire",
      logoUrl: null,
      firstParty: false,
      redirectDomain: "host.cire.example",
    },
    scopes: ["openid"],
    signedIn: true,
    pendingDeletion: true,
    profiles: [],
    linkedProfileIds: [],
    mainProfileId: null,
    chooseProfile: false,
    readyProfileIds: [],
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderPage() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the page reads no auth context
  const value = {} as any;
  return renderAt(
    `/authorize?request=${REQUEST_ID}`,
    [{ path: "/authorize", component: AuthorizePage }],
    {
      wrapper: (props) => <AuthContext value={value}>{props.children}</AuthContext>,
    },
  );
}

describe("<AuthorizePage /> when the deletion screen's code fails to load", () => {
  it("says so and still goes back to the app", async () => {
    mocks.decline.mockResolvedValue({ redirectTo: "https://host.cire.example/back" });

    renderPage();

    const back = await screen.findByRole("button", { name: "Back to Cire" });
    expect(screen.getByText(/could not finish loading/)).toBeDefined();
    fireEvent.click(back);

    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://host.cire.example/back"));
    expect(mocks.decline).toHaveBeenCalledWith(REQUEST_ID);
  });
});
