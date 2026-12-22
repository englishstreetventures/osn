import type {
  PasskeysClient,
  RecoveryClient,
  SecurityEventsClient,
  StepUpClient,
  TotpClient,
} from "@osn/client";
import { epochMilliseconds } from "@shared/temporal/now";
import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PasskeysView } from "../src/PasskeysView";
import { RecoveryCodesView } from "../src/RecoveryCodesView";
import { SecurityEventsBanner } from "../src/SecurityEventsBanner";
import { TotpView } from "../src/TotpView";
import { reloadTab } from "./helpers/reload";

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const KEY = "osn.step_up.pending";
const ALICE = "usr_alice";
const TOKEN = "stpup_resumed";

const stepUp = {
  passkeyBegin: vi.fn(),
  passkeyComplete: vi.fn(),
  emailBegin: vi.fn(),
  emailStatus: vi.fn(),
  emailResend: vi.fn(),
  totpComplete: vi.fn(),
};
const asStepUp = stepUp as unknown as StepUpClient;

interface Host {
  name: string;
  purpose: string;
  view: (profileId: string | undefined, passkeyOnly?: boolean) => JSX.Element;
  open: () => Promise<void>;
  act: ReturnType<typeof vi.fn>;
}

const press = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name }));
};

const registerBegin = vi.fn();
const enrollBegin = vi.fn();
const disable = vi.fn();
const generateRecoveryCodes = vi.fn();
const acknowledgeAll = vi.fn();
const listEvents = vi.fn();
const totpStatus = vi.fn();

const totp = { status: totpStatus, enrollBegin, disable } as unknown as TotpClient;
const totpView: Host["view"] = (profileId, passkeyOnly) => (
  <TotpView client={totp} stepUpClient={asStepUp} profileId={profileId} passkeyOnly={passkeyOnly} />
);

const HOSTS: Host[] = [
  {
    name: "PasskeysView, to add a passkey",
    purpose: "passkey_register",
    view: (profileId, passkeyOnly) => (
      <PasskeysView
        client={
          {
            list: vi.fn().mockResolvedValue({ passkeys: [] }),
            registerBegin,
          } as unknown as PasskeysClient
        }
        stepUpClient={asStepUp}
        profileId={profileId}
        runPasskeyRegistration={() => new Promise(() => {})}
        passkeyOnly={passkeyOnly}
      />
    ),
    open: () => press("Add a passkey"),
    act: registerBegin,
  },
  {
    name: "TotpView, to add an authenticator",
    purpose: "totp_enroll",
    view: totpView,
    open: () => press("Add an authenticator app"),
    act: enrollBegin,
  },
  {
    name: "TotpView, to remove one",
    purpose: "totp_disable",
    view: totpView,
    open: () => press("Remove iPhone"),
    act: disable,
  },
  {
    name: "RecoveryCodesView",
    purpose: "recovery_generate",
    view: (profileId, passkeyOnly) => (
      <RecoveryCodesView
        client={
          {
            generateRecoveryCodes,
            getRecoveryCodesStatus: vi
              .fn()
              .mockResolvedValue({ active: 0, total: 0, generatedAt: null }),
          } as unknown as RecoveryClient
        }
        stepUpClient={asStepUp}
        productName="Musubi"
        profileId={profileId}
        passkeyOnly={passkeyOnly}
      />
    ),
    open: () => press("Generate recovery codes"),
    act: generateRecoveryCodes,
  },
];

const BANNER: Host = {
  name: "SecurityEventsBanner",
  purpose: "security_event_ack",
  view: (profileId) => (
    <SecurityEventsBanner
      client={{ list: listEvents, acknowledgeAll } as unknown as SecurityEventsClient}
      stepUpClient={asStepUp}
      productName="Musubi"
      profileId={profileId}
    />
  ),
  open: () => press("Acknowledge"),
  act: acknowledgeAll,
};

const waitHeading = () => screen.queryByRole("heading", { name: "Check your email" });

async function settle() {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  stepUp.emailBegin.mockResolvedValue({
    requestId: "stepup_0123456789ab",
    claimSecret: "c".repeat(64),
    pairingCode: "47",
    expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
  });
  stepUp.emailStatus.mockResolvedValue({ status: "pending", pairingCode: "47" });
  for (const act of [registerBegin, enrollBegin, disable, generateRecoveryCodes, acknowledgeAll]) {
    act.mockReturnValue(new Promise(() => {}));
  }
  listEvents.mockResolvedValue({
    events: [
      {
        id: "sev_abcdef012345",
        kind: "passkey_register",
        createdAt: 1_700_000_000,
        uaLabel: null,
        ipHash: null,
      },
    ],
  });
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const authenticatorFor = (host: Host) =>
  totpStatus.mockResolvedValue(
    host.purpose === "totp_disable"
      ? { enrolled: true, label: "iPhone", lastUsedAt: null, createdAt: 1_700_000_000 }
      : { enrolled: false, label: null, lastUsedAt: null, createdAt: null },
  );

async function waitOnLink(host: Host) {
  authenticatorFor(host);
  render(() => host.view(ALICE));
  await host.open();
  await press("Email me a link");
  await waitFor(() => expect(waitHeading()).not.toBeNull());
  expect(JSON.parse(sessionStorage.getItem(KEY) ?? "null")).toMatchObject({
    purpose: host.purpose,
    profileId: ALICE,
  });
}

describe.each([...HOSTS, BANNER])("$name", (host) => {
  it("comes back to the emailed link's wait after a reload, and acts on a press", async () => {
    await waitOnLink(host);
    reloadTab();
    stepUp.emailStatus.mockResolvedValue({
      status: "complete",
      token: { token: TOKEN, expiresIn: 300 },
    });
    render(() => host.view(ALICE));

    const go = await screen.findByRole("button", { name: "Continue" });
    await settle();
    expect(host.act).not.toHaveBeenCalled();

    fireEvent.click(go);
    await waitFor(() =>
      expect(host.act).toHaveBeenCalledWith(expect.objectContaining({ stepUpToken: TOKEN })),
    );
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("ends the wait when the person moves to another page", async () => {
    await waitOnLink(host);
    cleanup();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    render(() => host.view(ALICE));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("comes back to nothing under another profile", async () => {
    await waitOnLink(host);
    reloadTab();
    render(() => host.view("usr_bob"));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});

it.each(HOSTS)("$name: opens nothing by itself where no link can be sent", async (host) => {
  await waitOnLink(host);
  reloadTab();
  render(() => host.view(ALICE, true));
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("SecurityEventsBanner comes back to a wait only while it has events to show", async () => {
  await waitOnLink(BANNER);
  reloadTab();
  listEvents.mockResolvedValue({ events: [] });
  render(() => BANNER.view(ALICE));
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
});
