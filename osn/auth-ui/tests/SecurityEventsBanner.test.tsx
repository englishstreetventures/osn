// @vitest-environment happy-dom
import {
  SECURITY_EVENT_KIND_VALUES,
  type SecurityEventsClient,
  type SecurityEventSummary,
  type StepUpClient,
} from "@osn/client";
import { render, cleanup, screen, fireEvent, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { SecurityEventsBanner } from "../src/SecurityEventsBanner";
import { dialogDescription } from "./helpers/dialog";
import { SERVER, alertsText, apiError } from "./helpers/errors";
import { withoutAnimations } from "./helpers/motion";

// The step-up sheet closes at once, as under reduced motion, and hands its
// outcome over then (`helpers/motion.ts`).
withoutAnimations();

/**
 * Settings banner for out-of-band security events (M-PK1b). Tests cover:
 *   - empty list renders nothing (banner collapses entirely)
 *   - every kind the client lists has a headline of its own
 *   - an event shows its time and device under its headline
 *   - unknown kinds fall through to a general headline (forward-compat)
 *   - the host's security settings are linked when it gives them
 *   - "Acknowledge" opens the step-up dialog, NOT the ack endpoint directly
 *   - a successful step-up ceremony calls acknowledgeAll and optimistically removes the events
 *   - a rejected acknowledgeAll shows the map's sentence in the banner, never its text
 */

interface ClientStub {
  list: ReturnType<typeof vi.fn>;
  acknowledge: ReturnType<typeof vi.fn>;
  acknowledgeAll: ReturnType<typeof vi.fn>;
}

interface StepUpStub {
  passkeyBegin: ReturnType<typeof vi.fn>;
  passkeyComplete: ReturnType<typeof vi.fn>;
  emailBegin: ReturnType<typeof vi.fn>;
  emailStatus: ReturnType<typeof vi.fn>;
  emailResend: ReturnType<typeof vi.fn>;
}

function makeClientStub(): ClientStub {
  return {
    list: vi.fn(),
    acknowledge: vi.fn(),
    acknowledgeAll: vi.fn(),
  };
}

function makeStepUpStub(): StepUpStub {
  return {
    passkeyBegin: vi.fn(),
    passkeyComplete: vi.fn(),
    emailBegin: vi.fn().mockResolvedValue({
      requestId: "stepup_0123456789ab",
      claimSecret: "c".repeat(64),
      pairingCode: "47",
      expiresAt: 1_900_000_000,
    }),
    emailStatus: vi.fn().mockResolvedValue({
      status: "complete",
      token: { token: "eyJ.step.up", expiresIn: 300 },
    }),
    emailResend: vi.fn(),
  };
}

/** The headline for a kind the banner does not know. */
const GENERAL_HEADLINE = "Something changed on your Musubi account";

const asClient = (s: ClientStub): SecurityEventsClient => s as unknown as SecurityEventsClient;
const asStepUp = (s: StepUpStub): StepUpClient => s as unknown as StepUpClient;

const recoveryGenerateEvent: SecurityEventSummary = {
  id: "sev_abcdef012345",
  kind: "recovery_code_generate",
  createdAt: 1_700_000_000,
  uaLabel: "Firefox on macOS",
  ipHash: "deadbeef",
};

const recoveryConsumeEvent: SecurityEventSummary = {
  id: "sev_ffffff000000",
  kind: "recovery_code_consume",
  createdAt: 1_700_000_500,
  uaLabel: "Safari on iOS",
  ipHash: "cafebabe",
};

let stub: ClientStub;
let stepUp: StepUpStub;

describe("SecurityEventsBanner", () => {
  beforeEach(() => {
    stub = makeClientStub();
    stepUp = makeStepUpStub();
  });

  afterEach(() => cleanup());

  it("renders nothing when the list is empty", async () => {
    const counts: number[] = [];
    stub.list.mockResolvedValue({ events: [] });
    const { container } = render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
        onVisibleCountChange={(count) => counts.push(count)}
      />
    ));
    // The count comes once the read has landed, so the page is read after it.
    await waitFor(() => expect(counts).toEqual([0]));
    expect(container.textContent?.trim()).toBe("");
  });

  // Every kind the server can record has a headline of its own, so the reader
  // learns what happened, never only that something did.
  it("gives every kind of event a headline of its own, never the general one", async () => {
    const events = SECURITY_EVENT_KIND_VALUES.map((kind, i): SecurityEventSummary => ({
      ...recoveryGenerateEvent,
      id: `sev_${String(i).padStart(12, "0")}`,
      kind,
    }));
    stub.list.mockResolvedValue({ events });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
      />
    ));
    await screen.findByRole("button", { name: /Acknowledge/ });

    const headlines = screen.getAllByTestId("security-event-headline").map((h) => h.textContent);
    expect(headlines).toHaveLength(SECURITY_EVENT_KIND_VALUES.length);
    expect(new Set(headlines).size).toBe(SECURITY_EVENT_KIND_VALUES.length);
    for (const headline of headlines) {
      expect(headline).not.toBe(GENERAL_HEADLINE);
      expect(headline).toContain("Musubi");
    }
  });

  it("says when and on which device, under the headline", async () => {
    stub.list.mockResolvedValue({ events: [recoveryConsumeEvent] });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
      />
    ));
    await waitFor(() => {
      expect(screen.getByText(/a recovery code was used on your Musubi account/i)).toBeTruthy();
      expect(screen.getByText(/Safari on iOS/)).toBeTruthy();
    });
  });

  it("falls back to a general headline for a kind it does not know (forward-compat)", async () => {
    const futureEvent = {
      ...recoveryGenerateEvent,
      id: "sev_future0000",
      kind: "passkey_registered" as unknown as SecurityEventSummary["kind"],
    };
    stub.list.mockResolvedValue({ events: [futureEvent] });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
      />
    ));
    await waitFor(() => {
      expect(screen.getByTestId("security-event-headline").textContent).toBe(GENERAL_HEADLINE);
    });
  });

  // The way to act: the host's security settings, in the same tab.
  it("links to the host's security settings when it gives one, and to nothing when it does not", async () => {
    stub.list.mockResolvedValue({ events: [recoveryGenerateEvent] });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
        securityHref="/settings#security"
      />
    ));
    const link = await screen.findByRole("link", { name: "your security settings" });
    expect(link.getAttribute("href")).toBe("/settings#security");
    expect(link.getAttribute("target")).toBeNull();
    expect(link.closest("p")?.textContent).toMatch(
      /^If this wasn't you, sign out the devices you don't know and remove anything you didn't add, in your security settings\.$/,
    );
    cleanup();

    stub.list.mockResolvedValue({ events: [recoveryGenerateEvent] });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
      />
    ));
    await screen.findByRole("button", { name: /Acknowledge/ });
    expect(screen.queryByRole("link")).toBeNull();
    expect(
      screen.getByText(/^If this wasn't you, sign out the devices you don't know/),
    ).toBeTruthy();
  });

  // The sheet says why, in one line under its title.
  it("says why on the step-up sheet before the alerts are acknowledged", async () => {
    stub.list.mockResolvedValue({ events: [recoveryGenerateEvent] });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
      />
    ));
    fireEvent.click(await screen.findByRole("button", { name: /Acknowledge/ }));
    expect(await dialogDescription("Confirm it's you")).toBe(
      "To acknowledge these alerts, confirm it's you.",
    );
  });

  // Clicking "Acknowledge" must NOT hit the ack endpoint with the raw
  // access token — it opens the step-up dialog instead.
  it("'Acknowledge' opens the step-up dialog; ack-all is only called after a token is minted", async () => {
    stub.list
      .mockResolvedValueOnce({ events: [recoveryGenerateEvent, recoveryConsumeEvent] })
      .mockResolvedValueOnce({ events: [] });
    stub.acknowledgeAll.mockResolvedValue({ acknowledged: 2 });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
      />
    ));
    await waitFor(() => screen.getByRole("button", { name: /Acknowledge/ }));

    fireEvent.click(screen.getByRole("button", { name: /Acknowledge/ }));

    // The step-up dialog is open; the ack endpoint has NOT been called yet.
    expect(stub.acknowledgeAll).not.toHaveBeenCalled();

    // Drive the OTP flow in the step-up dialog.
    await waitFor(() => screen.getByRole("button", { name: /Email me a link/i }));
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    // The link is confirmed elsewhere; coming back to the tab polls at once.
    window.dispatchEvent(new Event("focus"));
    flush();

    await waitFor(() =>
      expect(stub.acknowledgeAll).toHaveBeenCalledWith({
        stepUpToken: "eyJ.step.up",
      }),
    );
    // The list read once more, after the acknowledgement: what it holds stays.
    await waitFor(() => expect(stub.list).toHaveBeenCalledTimes(2));
    // Banner collapses.
    await waitFor(() => {
      expect(screen.queryByText(/recovery codes were regenerated/i)).toBeNull();
    });
  });

  // osn-api keeps an email change unacknowledged for a while after it, so an
  // acknowledgement can clear fewer events than the banner shows.
  it("keeps on show what the acknowledgement left, reading the list again", async () => {
    const emailChanged: SecurityEventSummary = {
      ...recoveryGenerateEvent,
      id: "sev_email00000000",
      kind: "email_changed",
    };
    stub.list
      .mockResolvedValueOnce({ events: [recoveryGenerateEvent, emailChanged] })
      .mockResolvedValueOnce({ events: [emailChanged] });
    stub.acknowledgeAll.mockResolvedValue({ acknowledged: 1 });
    const counts: number[] = [];
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
        onVisibleCountChange={(count) => counts.push(count)}
      />
    ));
    fireEvent.click(await screen.findByRole("button", { name: /Acknowledge/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Email me a link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    window.dispatchEvent(new Event("focus"));
    flush();

    await waitFor(() => expect(stub.list).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByText(/your Musubi recovery codes were regenerated/i)).toBeNull(),
    );
    expect(screen.getByText("The email on your Musubi account was changed")).toBeTruthy();
    // Never reported empty on the way: the email change never left the screen.
    expect(counts).not.toContain(0);
    expect(counts.at(-1)).toBe(1);
  });

  // The read after an acknowledgement can fail (a 429, no connection). Which
  // events osn-api still holds is known only from the list, whatever the count
  // it acknowledged: an event the banner never drew counts too, and an email
  // change in its hold does not. So what was shown stays, with the reason.
  it.each([
    ["fewer than shown", 1],
    ["as many as shown", 2],
  ] as const)(
    "after acknowledging %s, a list that cannot be read again keeps what was shown",
    async (_, acknowledged) => {
      stub.list
        .mockResolvedValueOnce({ events: [recoveryGenerateEvent, recoveryConsumeEvent] })
        .mockRejectedValueOnce(apiError("PLANTED-list", 503, "temporarily_unavailable"));
      stub.acknowledgeAll.mockResolvedValue({ acknowledged });
      const counts: number[] = [];
      render(() => (
        <SecurityEventsBanner
          client={asClient(stub)}
          stepUpClient={asStepUp(stepUp)}
          productName="Musubi"
          onVisibleCountChange={(n) => counts.push(n)}
        />
      ));
      fireEvent.click(await screen.findByRole("button", { name: /Acknowledge/ }));
      fireEvent.click(await screen.findByRole("button", { name: /Email me a link/i }));
      await screen.findByRole("heading", { name: "Check your email" });
      window.dispatchEvent(new Event("focus"));
      flush();

      await waitFor(() => expect(stub.list).toHaveBeenCalledTimes(2));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(SERVER);
      expect(alertsText()).not.toContain("PLANTED");
      expect(screen.queryAllByTestId("security-event-headline")).toHaveLength(2);
      expect(counts).not.toContain(0);
    },
  );

  // osn-api acknowledges every event it holds but an email change in its hold,
  // including one recorded while the step-up was open, so the count it answers
  // can match what was shown while the email change stays.
  it("keeps an email change osn-api kept, though it acknowledged as many as were shown", async () => {
    const emailChanged: SecurityEventSummary = {
      ...recoveryGenerateEvent,
      id: "sev_email00000001",
      kind: "email_changed",
    };
    stub.list
      .mockResolvedValueOnce({ events: [recoveryGenerateEvent, emailChanged] })
      .mockResolvedValueOnce({ events: [emailChanged] });
    stub.acknowledgeAll.mockResolvedValue({ acknowledged: 2 });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
      />
    ));
    fireEvent.click(await screen.findByRole("button", { name: /Acknowledge/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Email me a link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    window.dispatchEvent(new Event("focus"));
    flush();

    await waitFor(() =>
      expect(screen.queryByText(/your Musubi recovery codes were regenerated/i)).toBeNull(),
    );
    expect(screen.getByText("The email on your Musubi account was changed")).toBeTruthy();
  });

  it("reads a rejected acknowledgeAll as the map's sentence, never its text", async () => {
    stub.list.mockResolvedValue({ events: [recoveryGenerateEvent] });
    stub.acknowledgeAll.mockRejectedValue(
      apiError("PLANTED server on fire", 500, "internal_error"),
    );
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
      />
    ));
    await waitFor(() => screen.getByRole("button", { name: /Acknowledge/ }));
    fireEvent.click(screen.getByRole("button", { name: /Acknowledge/ }));
    await waitFor(() => screen.getByRole("button", { name: /Email me a link/i }));
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    // The link is confirmed elsewhere; coming back to the tab polls at once.
    window.dispatchEvent(new Event("focus"));
    flush();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(SERVER);
    expect(alertsText()).not.toContain("PLANTED");
  });

  // A host may mount this in an application shell rather than a settings
  // panel. There a thrown resource blanks every route, and a host stacking its
  // own banners under this one needs to know whether this one is showing.

  it("renders nothing, rather than throwing, when the list cannot be read", async () => {
    const counts: number[] = [];
    stub.list.mockRejectedValue(new Error("Request failed: 429"));
    const { container } = render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
        onVisibleCountChange={(count) => counts.push(count)}
      />
    ));
    await waitFor(() => expect(counts).toEqual([0]));
    expect(container.textContent?.trim()).toBe("");
  });

  it("reports its count only once the read has settled", async () => {
    const counts: number[] = [];
    let resolveList: (value: { events: SecurityEventSummary[] }) => void = () => {};
    stub.list.mockReturnValue(
      new Promise<{ events: SecurityEventSummary[] }>((resolve) => {
        resolveList = resolve;
      }),
    );
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
        onVisibleCountChange={(count) => counts.push(count)}
      />
    ));

    // Silence while the request is in flight is the point: a host told "0"
    // here would show its own banner and then have to pull it away.
    expect(counts).toEqual([]);

    resolveList({ events: [recoveryGenerateEvent] });
    await waitFor(() => expect(counts).toEqual([1]));
  });

  it("reports zero for an empty list", async () => {
    const counts: number[] = [];
    stub.list.mockResolvedValue({ events: [] });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
        onVisibleCountChange={(count) => counts.push(count)}
      />
    ));
    await waitFor(() => expect(counts).toEqual([0]));
  });

  it("reports zero for a list it could not read", async () => {
    const counts: number[] = [];
    stub.list.mockRejectedValue(new Error("Request failed: 429"));
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
        onVisibleCountChange={(count) => counts.push(count)}
      />
    ));
    await waitFor(() => expect(counts).toEqual([0]));
  });

  it("reports zero again once the events are acknowledged", async () => {
    const counts: number[] = [];
    stub.list
      .mockResolvedValueOnce({ events: [recoveryGenerateEvent] })
      .mockResolvedValueOnce({ events: [] });
    stub.acknowledgeAll.mockResolvedValue({ acknowledged: 1 });
    render(() => (
      <SecurityEventsBanner
        client={asClient(stub)}
        stepUpClient={asStepUp(stepUp)}
        productName="Musubi"
        onVisibleCountChange={(count) => counts.push(count)}
      />
    ));
    await waitFor(() => expect(counts).toEqual([1]));

    fireEvent.click(screen.getByRole("button", { name: /Acknowledge/ }));
    await waitFor(() => screen.getByRole("button", { name: /Email me a link/i }));
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    // The link is confirmed elsewhere; coming back to the tab polls at once.
    window.dispatchEvent(new Event("focus"));
    flush();

    await waitFor(() => expect(counts).toEqual([1, 0]));
  });
});
