import { cleanup, render, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const report = (count: number) => {
  captured.report?.(count);
  flush();
};

const captured = vi.hoisted(() => ({
  report: undefined as ((count: number) => void) | undefined,
  promptProfile: undefined as string | undefined,
}));

vi.mock("../../src/components/SecurityEventsBannerMount", () => ({
  default: (props: { onVisibleCountChange?: (count: number) => void }) => {
    captured.report = props.onVisibleCountChange;
    return <div data-testid="events" />;
  },
}));
vi.mock("../../src/components/RecoveryCodesPrompt", () => ({
  RecoveryCodesPrompt: (props: { profileId: string }) => {
    captured.promptProfile = props.profileId;
    return <div data-testid="prompt" />;
  },
}));

import AccountBannerStack from "../../src/components/AccountBannerStack";

afterEach(() => {
  cleanup();
  captured.report = undefined;
  captured.promptProfile = undefined;
});

describe("<AccountBannerStack />", () => {
  it("withholds the prompt until the event count settles", () => {
    render(() => <AccountBannerStack profileId="prof_1" />);

    expect(screen.getByTestId("events")).toBeTruthy();
    expect(screen.queryByTestId("prompt")).toBeNull();
  });

  it("shows the prompt once the events banner settles with nothing", () => {
    render(() => <AccountBannerStack profileId="prof_1" />);
    report(0);
    expect(screen.getByTestId("prompt")).toBeTruthy();
  });

  it("suppresses the prompt while a security event is unacknowledged", () => {
    render(() => <AccountBannerStack profileId="prof_1" />);
    report(2);
    expect(screen.getByTestId("events")).toBeTruthy();
    expect(screen.queryByTestId("prompt")).toBeNull();
  });

  it("shows the prompt after the events are acknowledged", () => {
    render(() => <AccountBannerStack profileId="prof_1" />);
    report(2);
    report(0);
    expect(screen.getByTestId("prompt")).toBeTruthy();
  });

  it("takes up no vertical space while neither banner has anything to say", () => {
    const { container } = render(() => <AccountBannerStack profileId="prof_1" />);
    report(0);

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).not.toMatch(/(^|\s)(py|pt|pb)-/);
    const eventsSlot = screen.getByTestId("events").parentElement as HTMLElement;
    expect(eventsSlot.className).not.toMatch(/(^|\s)pt-/);
  });

  it("gives the events banner its spacing only when it is showing", () => {
    render(() => <AccountBannerStack profileId="prof_1" />);
    report(1);
    const eventsSlot = screen.getByTestId("events").parentElement as HTMLElement;
    expect(eventsSlot.className).toMatch(/(^|\s)pt-6(\s|$)/);
  });

  it("hands the recovery prompt the signed-in profile", () => {
    render(() => <AccountBannerStack profileId="prof_1" />);
    report(0);
    expect(captured.promptProfile).toBe("prof_1");
  });
});
