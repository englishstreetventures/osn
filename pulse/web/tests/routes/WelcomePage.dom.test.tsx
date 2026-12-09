import { cleanup, fireEvent, render as _baseRender } from "@solidjs/testing-library";
import type { JSX } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wrapRouter } from "../helpers/router";

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../helpers/toast");
  return toastMock();
});

import { authState, fakeSession } from "../helpers/auth";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  return rpAuthSolidMock();
});

const mockNavigate = vi.fn();
vi.mock("@solidjs/router", async () => {
  const actual = await vi.importActual<typeof import("@solidjs/router")>("@solidjs/router");
  return { ...actual, useNavigate: () => mockNavigate };
});

const mockMarkResolved = vi.fn();
vi.mock("../../src/lib/onboarding", () => ({
  markOnboardingResolvedThisSession: (...a: unknown[]) => mockMarkResolved(...a),
}));

vi.mock("../../src/components/onboarding/OnboardingStepper", () => ({
  OnboardingStepper: (props: {
    displayName: string | null;
    profileId: string;
    onCompleted: (profileId: string) => void;
  }) => (
    <div data-testid="stepper">
      stepper:{props.displayName ?? "anon"}:{props.profileId}
      <button data-testid="complete" onClick={() => props.onCompleted("usr_started")}>
        complete
      </button>
    </div>
  ),
}));

import { WelcomePage } from "../../src/routes/welcome";

const render: typeof _baseRender = ((factory: () => JSX.Element) =>
  _baseRender(wrapRouter(factory))) as unknown as typeof _baseRender;

describe("WelcomePage", () => {
  beforeEach(() => {
    authState.session = fakeSession({ displayName: "Sarah" });
    mockNavigate.mockReset();
    mockMarkResolved.mockReset();
  });

  afterEach(() => cleanup());

  it("falls back to @handle when the session carries no displayName", () => {
    authState.session = fakeSession({ displayName: null, handle: "sarah" });
    const { getByText } = render(() => <WelcomePage />);
    expect(getByText("stepper:@sarah:usr_test")).toBeTruthy();
  });

  it("shows the sign-in fallback when no session is present", () => {
    authState.session = null;
    const { getByText, queryByTestId } = render(() => <WelcomePage />);
    expect(getByText("Sign in to continue")).toBeTruthy();
    expect(queryByTestId("stepper")).toBeNull();
  });

  it("marks the session resolved BEFORE navigating home on completion", () => {
    const { getByTestId } = render(() => <WelcomePage />);
    fireEvent.click(getByTestId("complete"));
    expect(mockMarkResolved).toHaveBeenCalledTimes(1);
    expect(mockMarkResolved).toHaveBeenCalledWith("usr_started");
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
    const markOrder = mockMarkResolved.mock.invocationCallOrder[0];
    const navOrder = mockNavigate.mock.invocationCallOrder[0];
    expect(markOrder).toBeLessThan(navOrder);
  });
});
