import type { AccountDeletionOpenAction } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import type { Component } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exportAccount: vi.fn(),
  cancelAccountDeletion: vi.fn(),
  deleteAccount: vi.fn(),
  preview: vi.fn(),
  emailBegin: vi.fn(),
  emailStatus: vi.fn(),
}));

vi.mock("../../src/lib/authClients", () => ({
  accountClient: {
    exportAccount: mocks.exportAccount,
    sendDataLink: vi.fn(),
    cancelAccountDeletion: mocks.cancelAccountDeletion,
    deleteAccount: mocks.deleteAccount,
    getAccountDeletionPreview: mocks.preview,
    getAccountDeletionStatus: () =>
      Promise.resolve({ scheduled: true, scheduledFor: 1_795_424_400, softDeletedAt: 0 }),
  },
  stepUpClient: { emailBegin: mocks.emailBegin, emailStatus: mocks.emailStatus },
  totpClient: { status: () => Promise.resolve({ enrolled: false }) },
}));
vi.mock("../../src/components/ShellDialogs", () => ({
  useShellDialogs: () => ({
    open: vi.fn(),
    load: () => Promise.resolve(),
    ready: () => true,
    failed: () => false,
  }),
}));

import { AccountDataActions } from "../../src/components/AccountDataActions";
import DeletionWindow from "../../src/components/DeletionWindow";
import "../../src/components/StepUpSheet";
import { DeleteAccountPage } from "../../src/pages/DeleteAccountPage";
import { reloadTab } from "../test-support/reload";

const WAIT = "osn.step_up.pending";
const DRAFT = "musubi.delete_account.draft";
const ALICE = "usr_alice";
const TOKEN = "stpup_resumed";

const ORG: AccountDeletionOpenAction = {
  id: "osn:organisation:org_acme",
  app: "osn",
  kind: "organisation_owned",
  label: "You own Acme (@acme).",
  choices: [
    { choice: "transfer", description: "@bob becomes the owner.", erased_on: null },
    { choice: "delete", description: "The organisation is deleted.", erased_on: null },
  ],
  default_choice: null,
  link: null,
  organisation: { id: "org_acme", handle: "acme", name: "Acme" },
  successor: { profile_id: "usr_bob", handle: "bob", display_name: "Bob", role: "member" },
  candidates: [],
};
const NEW: AccountDeletionOpenAction = {
  ...ORG,
  id: "osn:organisation:org_new",
  label: "You own New.",
};

const previewOf = (...open_actions: AccountDeletionOpenAction[]) => ({
  open_actions,
  could_not_check: [],
  pending_invites: 0,
});

function authValue(profileId: string) {
  const token = `h.${btoa(JSON.stringify({ sub: profileId, handle: "alice" }))}.s`;
  return {
    sessionError: () => undefined,
    session: () => ({ accessToken: token, idToken: null, expiresAt: 0, scopes: [] }),
    profiles: () => [],
    activeProfileId: () => profileId,
    pendingDeletion: () => false,
    renewSession: () => Promise.resolve(),
    logout: () => Promise.resolve(true),
  };
}

function mount(component: Component, profileId = ALICE) {
  renderAt("/", [{ path: "/", component }], {
    wrapper: (props) => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
      <AuthContext value={authValue(profileId) as any}>{props.children}</AuthContext>
    ),
  });
}

const press = async (name: string) => {
  const button = await waitFor(() => {
    const found = screen.getByRole("button", { name });
    expect(found.hasAttribute("disabled")).toBe(false);
    return found;
  });
  fireEvent.click(button);
};
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const confirmed = () =>
  mocks.emailStatus.mockResolvedValue({
    status: "complete",
    token: { token: TOKEN, expiresIn: 300 },
  });

async function openDeletion() {
  await press("Continue");
  await screen.findByRole("heading", { name: "What needs an answer" });
  fireEvent.click(await screen.findByRole("radio", { name: "@bob becomes the owner." }));
  await press("Continue");
  fireEvent.input(await screen.findByLabelText("Your handle"), { target: { value: "alice" } });
  await press("Delete my account");
}

const HOSTS = [
  {
    name: "the data download",
    purpose: "account_export",
    component: AccountDataActions,
    open: () => press("Download my data"),
    act: mocks.exportAccount,
    sent: { stepUpToken: TOKEN },
  },
  {
    name: "Keep my account",
    purpose: "account_restore",
    component: () => <DeletionWindow />,
    open: () => press("Keep my account"),
    act: mocks.cancelAccountDeletion,
    sent: { stepUpToken: TOKEN },
  },
  {
    name: "the account's deletion",
    purpose: "account_delete",
    component: DeleteAccountPage,
    open: openDeletion,
    act: mocks.deleteAccount,
    sent: {
      confirmHandle: "alice",
      stepUpToken: TOKEN,
      choices: [{ action: ORG.id, choice: "transfer" }],
    },
  },
];
type Host = (typeof HOSTS)[number];

async function waitOnLink(host: Host) {
  mount(host.component);
  await host.open();
  await press("Email me a link");
  await screen.findByRole("heading", { name: "Check your email" });
  expect(JSON.parse(sessionStorage.getItem(WAIT) ?? "null")).toMatchObject({
    purpose: host.purpose,
    profileId: ALICE,
  });
}

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  mocks.preview.mockResolvedValue(previewOf(ORG));
  mocks.emailBegin.mockResolvedValue({
    requestId: "stepup_0123456789ab",
    claimSecret: "c".repeat(64),
    pairingCode: "47",
    expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
  });
  mocks.emailStatus.mockResolvedValue({ status: "pending", pairingCode: "47" });
  for (const act of [mocks.exportAccount, mocks.cancelAccountDeletion, mocks.deleteAccount]) {
    act.mockReturnValue(new Promise(() => {}));
  }
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe.each(HOSTS)("a step-up for $name", (host) => {
  it("comes back to its emailed link after a reload, and goes on with a press", async () => {
    await waitOnLink(host);
    reloadTab();
    confirmed();
    mount(host.component);

    await screen.findByText("You've confirmed it's you. Choose Continue to go on.");
    const go = within(screen.getByRole("dialog")).getByRole("button", { name: "Continue" });
    await settle();
    expect(host.act).not.toHaveBeenCalled();

    fireEvent.click(go);
    await waitFor(() => expect(host.act).toHaveBeenCalledWith(host.sent));
    expect(sessionStorage.length).toBe(0);
  });

  it("is over once the person leaves the page", async () => {
    await waitOnLink(host);
    cleanup();
    expect(sessionStorage.length).toBe(0);
    mount(host.component);
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not come back under another profile", async () => {
    await waitOnLink(host);
    reloadTab();
    mount(host.component, "usr_bob");
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });
});

describe("a deletion the tab comes back to", () => {
  const DELETION = HOSTS[2]!;

  it("asks for an answer first when the fresh preview needs one", async () => {
    await waitOnLink(DELETION);
    reloadTab();
    mocks.preview.mockResolvedValue(previewOf(ORG, NEW));
    confirmed();
    mount(DeleteAccountPage);

    expect(await screen.findByText(NEW.label)).toBeTruthy();
    await settle();
    expect(screen.getByRole("heading", { name: "What needs an answer" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
    const kept = screen.getAllByRole("radio", { name: "@bob becomes the owner." });
    expect(kept.map((radio) => (radio as HTMLInputElement).checked)).toEqual([true, false]);

    fireEvent.click(kept[1]!);
    await press("Continue");
    const field = await screen.findByLabelText("Your handle");
    expect((field as HTMLInputElement).value).toBe("");
  });

  it("opens nothing when the person leaves while the apps are asked again", async () => {
    await waitOnLink(DELETION);
    reloadTab();
    let answer!: (value: unknown) => void;
    mocks.preview.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    mount(DeleteAccountPage);
    await waitFor(() => expect(mocks.preview).toHaveBeenCalledTimes(2));
    cleanup();
    answer(previewOf(ORG));
    await settle();
    expect(sessionStorage.length).toBe(0);
  });

  it("starts at the first step when its answers are gone", async () => {
    await waitOnLink(DELETION);
    reloadTab();
    sessionStorage.setItem(DRAFT, "{not json");
    mount(DeleteAccountPage);
    await settle();
    expect(screen.getByRole("heading", { name: "What happens" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps the answers only while it waits, and never the handle", async () => {
    await waitOnLink(DELETION);
    expect(JSON.parse(sessionStorage.getItem(DRAFT) ?? "null")).toEqual({
      profileId: ALICE,
      everything: false,
      answers: { [ORG.id]: { choice: "transfer" } },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(sessionStorage.getItem(DRAFT)).toBeNull());
  });
});
