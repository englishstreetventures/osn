import {
  AuthExpiredError,
  type PasskeysClient,
  type PasskeySummary,
  type StepUpClient,
  type StepUpToken,
} from "@osn/client";
import { Temporal } from "@shared/temporal";
import { toast } from "@shared/toast";
import { render, cleanup, screen, fireEvent, waitFor } from "@tools/solid-testing";
import { createSignal, flush, Loading } from "solid-js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { PasskeysView } from "../src/PasskeysView";
import type { SettingsRead } from "../src/settings-read";
import { dialogDescription } from "./helpers/dialog";
import {
  INPUT,
  PASSKEY_NOT_ADDED,
  SERVER,
  WAIT,
  alertsText,
  apiError,
  ceremonyError,
} from "./helpers/errors";

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
interface PasskeysStub {
  list: ReturnType<typeof vi.fn>;
  rename: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  registerBegin: ReturnType<typeof vi.fn>;
  registerComplete: ReturnType<typeof vi.fn>;
}

interface StepUpStub {
  passkeyBegin: ReturnType<typeof vi.fn>;
  passkeyComplete: ReturnType<typeof vi.fn>;
  emailBegin: ReturnType<typeof vi.fn>;
  emailStatus: ReturnType<typeof vi.fn>;
  emailResend: ReturnType<typeof vi.fn>;
}

const makePasskeys = (): PasskeysStub => ({
  list: vi.fn(),
  rename: vi.fn(),
  delete: vi.fn(),
  registerBegin: vi.fn(),
  registerComplete: vi.fn(),
});

const makeStepUp = (): StepUpStub => ({
  passkeyBegin: vi.fn(),
  passkeyComplete: vi.fn(),
  emailBegin: vi.fn(),
  emailStatus: vi.fn(),
  emailResend: vi.fn(),
});

const asPasskeys = (s: PasskeysStub): PasskeysClient => s as unknown as PasskeysClient;
const asStepUp = (s: StepUpStub): StepUpClient => s as unknown as StepUpClient;

const stepUpToken: StepUpToken = { token: "stpup_xxx", expiresIn: 300 };

const assertion = {
  id: "cred",
  rawId: "cred",
  response: {
    clientDataJSON: "Y2xpZW50RGF0YQ",
    authenticatorData: "YXV0aERhdGE",
    signature: "c2ln",
  },
  clientExtensionResults: {},
  type: "public-key" as const,
};

function armPasskeyStepUp(stub: StepUpStub) {
  stub.passkeyBegin.mockResolvedValue({ options: { challenge: "abc" } });
  stub.passkeyComplete.mockResolvedValue(stepUpToken);
}

const runPasskeyCeremony = () => Promise.resolve(assertion);

async function useThePasskeyFactor() {
  await waitFor(() => screen.getByRole("button", { name: /Use passkey/i }));
  fireEvent.click(screen.getByRole("button", { name: /Use passkey/i }));
}

const passkeyRows = [
  {
    id: "pk_aaaaaaaaaaaa",
    label: "Work laptop",
    aaguid: null,
    transports: null,
    backupEligible: false,
    backupState: false,
    createdAt: 1_700_000_000,
    lastUsedAt: 1_700_005_000,
  },
  {
    id: "pk_bbbbbbbbbbbb",
    label: null,
    aaguid: null,
    transports: null,
    backupEligible: true,
    backupState: true,
    createdAt: 1_700_000_100,
    lastUsedAt: null,
  },
];

const phoneRow = {
  id: "pk_cccccccccccc",
  label: "Phone",
  aaguid: null,
  transports: null,
  backupEligible: false,
  backupState: false,
  createdAt: 1_700_000_200,
  lastUsedAt: null,
};

const LAST_PASSKEY = "You can't remove your last passkey.";

function heldRead(rows: PasskeySummary[]) {
  let answer: (found: PasskeySummary[]) => void = () => {};
  const settled = new Promise<PasskeySummary[]>((resolve) => (answer = resolve));
  const read: SettingsRead<PasskeySummary[]> = {
    value: () => rows,
    state: () => "ready",
    failure: () => null,
    settled: () => settled,
    retry: () => {},
    write: () => () => {},
  };
  return { read, answer };
}

const describedBy = (el: Element) => (el.getAttribute("aria-describedby") ?? "").split(" ");

let pk: PasskeysStub;
let su: StepUpStub;

const LINK_REQUEST = {
  requestId: "stepup_0123456789ab",
  claimSecret: "c".repeat(64),
  pairingCode: "47",
  expiresAt: 1_900_000_000,
};

describe("PasskeysView", () => {
  beforeEach(() => {
    sessionStorage.clear();
    pk = makePasskeys();
    su = makeStepUp();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
  });

  it("holds its place under a host's Loading while the list loads", async () => {
    pk.list.mockReturnValue(new Promise(() => {}));
    render(() => (
      <Loading fallback={<p>HOST FALLBACK</p>}>
        <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />
      </Loading>
    ));
    await waitFor(() => expect(pk.list).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText("HOST FALLBACK")).toBeNull();
    expect(screen.getByRole("heading", { name: "Passkeys" })).toBeTruthy();
    const region = document.querySelector('[aria-busy="true"]');
    expect(region?.querySelector('[aria-hidden="true"]')).toBeTruthy();
  });

  it("renders the passkey list with user labels and friendly fallbacks", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

    await waitFor(() => {
      expect(screen.getByText(/Work laptop/)).toBeTruthy();
      expect(screen.getByText(/Synced passkey/)).toBeTruthy();
      expect(screen.getAllByText(/\(synced\)/)).toHaveLength(1);
    });
  });

  it("renames via step-up: editor → save → step-up dialog → client.rename with stepUpToken", async () => {
    pk.list.mockResolvedValueOnce({ passkeys: passkeyRows });
    pk.list.mockResolvedValueOnce({
      passkeys: [{ ...passkeyRows[0]!, label: "Primary" }, passkeyRows[1]!],
    });
    pk.rename.mockResolvedValue({ success: true });
    armPasskeyStepUp(su);

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        runPasskeyCeremony={runPasskeyCeremony}
      />
    ));

    await waitFor(() => screen.getAllByRole("button", { name: /^Rename / }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Rename / })[0]!);
    const input = screen.getByDisplayValue("Work laptop") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "  Primary  " } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));

    await useThePasskeyFactor();

    await waitFor(() =>
      expect(pk.rename).toHaveBeenCalledWith({
        id: "pk_aaaaaaaaaaaa",
        label: "Primary",
        stepUpToken: stepUpToken.token,
      }),
    );
    expect(pk.list).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a delete", () => fireEvent.click(screen.getAllByRole("button", { name: /^Remove / })[0]!)],
    [
      "a rename",
      () => {
        fireEvent.click(screen.getAllByRole("button", { name: /^Rename / })[0]!);
        fireEvent.input(screen.getByDisplayValue("Work laptop"), { target: { value: "Primary" } });
        fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
      },
    ],
  ])("offers no emailed code for %s", async (_, openSheet) => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        runPasskeyCeremony={runPasskeyCeremony}
      />
    ));

    await waitFor(() => screen.getAllByRole("button", { name: /^Remove / }));
    openSheet();
    await waitFor(() => screen.getByRole("button", { name: /Use passkey/i }));
    expect(screen.queryByRole("button", { name: /Email me a link/i })).toBeNull();
  });

  it("disables save when the draft label is empty / whitespace-only", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

    await waitFor(() => screen.getAllByRole("button", { name: /^Rename / }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Rename / })[0]!);

    const input = screen.getByDisplayValue("Work laptop") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "   " } });
    const save = screen.getByRole("button", { name: /^Save$/ }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it("takes a deleted row off at once, and holds a Remove pressed while the list is read again", async () => {
    let answerReread: (value: unknown) => void = () => {};
    pk.list.mockResolvedValueOnce({ passkeys: [...passkeyRows, phoneRow] });
    pk.list.mockReturnValueOnce(new Promise((resolve) => (answerReread = resolve)));
    pk.delete.mockResolvedValue({ success: true, remaining: 1 });
    armPasskeyStepUp(su);

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        profileId="prof_1"
        runPasskeyCeremony={runPasskeyCeremony}
        runPasskeyRegistration={() => new Promise(() => {})}
      />
    ));

    await waitFor(() => screen.getAllByRole("button", { name: /^Remove / }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Remove / })[0]!);
    await useThePasskeyFactor();
    await waitFor(() => expect(pk.list).toHaveBeenCalledTimes(2));

    expect(screen.queryByText("Work laptop")).toBeNull();
    const remove = screen.getByRole("button", { name: "Remove Synced passkey" });
    fireEvent.click(remove);
    expect(remove.getAttribute("aria-busy")).toBe("true");
    expect(
      (screen.getByRole("button", { name: "Add a passkey" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    answerReread({ passkeys: [] });
    await waitFor(() => expect(screen.queryByText("Synced passkey")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(su.passkeyBegin).toHaveBeenCalledTimes(1);
  });

  it("asks before a removal in the step-up sheet, named and described by the removal, never window.confirm", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    const confirm = vi.fn(() => true);
    window.confirm = confirm;
    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        runPasskeyCeremony={runPasskeyCeremony}
      />
    ));

    await waitFor(() => screen.getByRole("button", { name: "Remove Work laptop" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Work laptop" }));

    const sheet = await waitFor(() => screen.getByRole("dialog", { name: "Remove Work laptop?" }));
    const described = (sheet.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(described).toContain("You'll need another credential to sign in.");
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /^(Remove|Delete)$/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(pk.delete).not.toHaveBeenCalled();
    expect(su.passkeyBegin).not.toHaveBeenCalled();
  });

  it("names each row's actions by its passkey, so two rows never share a name", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

    await waitFor(() => screen.getByRole("button", { name: "Remove Work laptop" }));
    expect(screen.getByRole("button", { name: "Remove Synced passkey" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rename Work laptop" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rename Synced passkey" })).toBeTruthy();
  });

  it("shows a refused rename under the rename field, tied to it, never the error's text", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    pk.rename.mockRejectedValue(apiError("PLANTED Passkey not found"));
    armPasskeyStepUp(su);

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        runPasskeyCeremony={runPasskeyCeremony}
      />
    ));

    await waitFor(() => screen.getAllByRole("button", { name: /^Rename / }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Rename / })[0]!);
    const input = screen.getByDisplayValue("Work laptop") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "New label" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    await useThePasskeyFactor();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(INPUT);
    expect(alertsText()).not.toContain("PLANTED");
    const field = screen.getByDisplayValue("New label");
    expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("reads a refused delete as the map's sentence", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    pk.delete.mockRejectedValue(apiError("PLANTED-delete", 429, "rate_limited"));
    armPasskeyStepUp(su);

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        runPasskeyCeremony={runPasskeyCeremony}
      />
    ));

    await waitFor(() => screen.getAllByRole("button", { name: /^Remove / }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Remove / })[0]!);
    await useThePasskeyFactor();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(WAIT);
    expect(alertsText()).not.toContain("PLANTED");
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  describe("a list that fails to load", () => {
    it("says so with a Try again that reloads it, and keeps the view", async () => {
      pk.list
        .mockRejectedValueOnce(apiError("PLANTED-list", 500, "internal_error"))
        .mockResolvedValueOnce({ passkeys: passkeyRows });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Your passkeys didn't load.");
      expect(alert.textContent).not.toContain(SERVER);
      expect(alertsText()).not.toContain("PLANTED");
      expect(screen.getByRole("heading", { name: "Passkeys" })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => screen.getAllByRole("button", { name: /^Rename / }));
      expect(pk.list).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("names the wait on a 429", async () => {
      pk.list.mockRejectedValue(apiError("PLANTED-list-429", 429, "rate_limited"));
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(WAIT);
    });

    it.each([
      ["a 401", apiError("PLANTED-list-401", 401, "unauthorized")],
      ["an AuthExpiredError", new AuthExpiredError({ cause: new Error("PLANTED-expired") })],
    ])("offers no Try again once the session has ended (%s)", async (_, error) => {
      pk.list.mockRejectedValue(error);
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Your session has ended. Sign in again.");
      expect(alertsText()).not.toContain("PLANTED");
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    });
  });

  it("hides the Add-passkey button when profileId / runPasskeyRegistration are missing", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);
    await waitFor(() => screen.getAllByRole("button", { name: /^Rename / }));
    expect(screen.queryByRole("button", { name: /Add a passkey/i })).toBeNull();
  });

  it("add-passkey flow: step-up → registerBegin(stepUpToken) → browser ceremony → registerComplete → reload", async () => {
    pk.list.mockResolvedValueOnce({ passkeys: passkeyRows });
    pk.list.mockResolvedValueOnce({
      passkeys: [
        ...passkeyRows,
        {
          id: "pk_ccccccccccccc",
          label: null,
          aaguid: null,
          transports: null,
          backupEligible: false,
          backupState: false,
          createdAt: 1_700_001_000,
          lastUsedAt: null,
        },
      ],
    });
    pk.registerBegin.mockResolvedValue({ challenge: "chal" });
    pk.registerComplete.mockResolvedValue({ passkeyId: "pk_ccccccccccccc" });
    su.emailBegin.mockResolvedValue(LINK_REQUEST);
    su.emailStatus.mockResolvedValue({ status: "complete", token: stepUpToken });

    const runRegistration = vi.fn().mockResolvedValue({ id: "cred_abc" });

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        profileId="prof_123"
        runPasskeyRegistration={runRegistration}
      />
    ));

    await waitFor(() => screen.getByRole("button", { name: /Add a passkey/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));

    await waitFor(() => screen.getByRole("button", { name: /Email me a link/i }));
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    window.dispatchEvent(new Event("focus"));
    flush();

    await waitFor(() =>
      expect(pk.registerBegin).toHaveBeenCalledWith({
        profileId: "prof_123",
        stepUpToken: stepUpToken.token,
      }),
    );
    expect(runRegistration).toHaveBeenCalledWith({ challenge: "chal" });
    await waitFor(() =>
      expect(pk.registerComplete).toHaveBeenCalledWith({
        profileId: "prof_123",
        attestation: { id: "cred_abc" },
      }),
    );
    await waitFor(() => expect(pk.list).toHaveBeenCalledTimes(2));
    expect(toast.success).toHaveBeenCalledWith("Passkey added");
  });

  it("reads a refused add as the adding sentence, never the error's text", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    pk.registerBegin.mockRejectedValue(apiError("PLANTED Attestation rejected"));
    su.emailBegin.mockResolvedValue(LINK_REQUEST);
    su.emailStatus.mockResolvedValue({ status: "complete", token: stepUpToken });

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        profileId="prof_123"
        runPasskeyRegistration={vi.fn()}
      />
    ));

    await waitFor(() => screen.getByRole("button", { name: /Add a passkey/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await waitFor(() => screen.getByRole("button", { name: /Email me a link/i }));
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    window.dispatchEvent(new Event("focus"));
    flush();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn't add that passkey. Try again.");
    expect(alertsText()).not.toContain("PLANTED");
    expect(pk.registerComplete).not.toHaveBeenCalled();
  });

  it("re-enables Add passkey after the browser ceremony is cancelled", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    pk.registerBegin.mockResolvedValue({ challenge: "chal" });
    su.emailBegin.mockResolvedValue(LINK_REQUEST);
    su.emailStatus.mockResolvedValue({ status: "complete", token: stepUpToken });
    const runRegistration = vi
      .fn()
      .mockRejectedValue(ceremonyError("NotAllowedError", "PLANTED-add-ceremony"));

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        profileId="prof_123"
        runPasskeyRegistration={runRegistration}
      />
    ));

    await waitFor(() => screen.getByRole("button", { name: /Add a passkey/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add a passkey/i }));
    await waitFor(() => screen.getByRole("button", { name: /Email me a link/i }));
    fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
    await screen.findByRole("heading", { name: "Check your email" });
    window.dispatchEvent(new Event("focus"));
    flush();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(PASSKEY_NOT_ADDED);
    expect(alertsText()).not.toContain("PLANTED");
    expect(pk.registerComplete).not.toHaveBeenCalled();
    const addButton = screen.getByRole("button", {
      name: /Add a passkey/i,
    }) as HTMLButtonElement;
    await waitFor(() => expect(addButton.disabled).toBe(false));
  });

  it("disables Add passkey while a rename/delete step-up is in flight", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        profileId="prof_123"
        runPasskeyRegistration={vi.fn()}
      />
    ));

    await waitFor(() => screen.getAllByRole("button", { name: /^Remove / }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Remove / })[0]!);
    await waitFor(() => screen.getByRole("button", { name: /Use passkey/i }));

    const addButton = screen.getByRole("button", {
      name: /Add a passkey/i,
      hidden: true,
    }) as HTMLButtonElement;
    expect(addButton.disabled).toBe(true);
  });

  it("passkeyOnly: a removal waits for the passkey press and offers no link", async () => {
    pk.list.mockResolvedValueOnce({ passkeys: passkeyRows });
    pk.list.mockResolvedValueOnce({ passkeys: [passkeyRows[1]!] });
    pk.delete.mockResolvedValue({ success: true, remaining: 1 });
    armPasskeyStepUp(su);
    const runCeremony = vi.fn().mockResolvedValue(assertion);

    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        passkeyOnly
        runPasskeyCeremony={runCeremony}
      />
    ));

    await waitFor(() => screen.getByRole("button", { name: "Remove Work laptop" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Work laptop" }));
    await waitFor(() => screen.getByRole("dialog", { name: "Remove Work laptop?" }));
    expect(runCeremony).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Email me a link/i })).toBeNull();

    await useThePasskeyFactor();
    await waitFor(() =>
      expect(pk.delete).toHaveBeenCalledWith({
        id: "pk_aaaaaaaaaaaa",
        stepUpToken: stepUpToken.token,
      }),
    );
    expect(su.emailBegin).not.toHaveBeenCalled();
  });

  it("locks every Rename/Delete button while a step-up is in flight", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });

    render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

    await waitFor(() => screen.getAllByRole("button", { name: /^Remove / }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Remove / })[0]!);
    await waitFor(() => screen.getByRole("button", { name: /Use passkey/i }));
    const renameButtons = screen.getAllByRole("button", { name: /^Rename /, hidden: true });
    const deleteButtons = screen.getAllByRole("button", { name: /^Remove /, hidden: true });
    for (const b of [...renameButtons, ...deleteButtons]) {
      expect((b as HTMLButtonElement).disabled).toBe(true);
    }
  });
  it("says why on the sheet: adding a passkey, and renaming the one being renamed", async () => {
    pk.list.mockResolvedValue({ passkeys: passkeyRows });
    render(() => (
      <PasskeysView
        client={asPasskeys(pk)}
        stepUpClient={asStepUp(su)}
        profileId="prof_123"
        runPasskeyRegistration={vi.fn()}
      />
    ));
    await waitFor(() => screen.getByRole("button", { name: "Add a passkey" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a passkey" }));
    expect(await dialogDescription("Confirm it's you")).toBe("To add a passkey, confirm it's you.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const rename = screen.getByRole("button", { name: "Rename Work laptop" }) as HTMLButtonElement;
    await waitFor(() => expect(rename.disabled).toBe(false));
    fireEvent.click(rename);
    fireEvent.input(screen.getByDisplayValue("Work laptop"), { target: { value: "Primary" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(await dialogDescription("Confirm it's you")).toBe(
      "To rename Work laptop, confirm it's you.",
    );
  });
  describe("the last passkey", () => {
    it("disables Remove with one passkey, described by the line that says why", async () => {
      pk.list.mockResolvedValue({ passkeys: [passkeyRows[0]!] });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

      const remove = (await screen.findByRole("button", {
        name: "Remove Work laptop",
      })) as HTMLButtonElement;
      expect(remove.disabled).toBe(true);
      const ids = describedBy(remove);
      const lines = ids.map((id) => document.getElementById(id)?.textContent ?? "");
      expect(lines).toContain(LAST_PASSKEY);
      expect(
        (screen.getByRole("button", { name: "Rename Work laptop" }) as HTMLButtonElement).disabled,
      ).toBe(false);
    });

    it("enables every Remove with two passkeys, none described by the rule", async () => {
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

      await screen.findByRole("button", { name: "Remove Work laptop" });
      const rule = screen.getByText(LAST_PASSKEY);
      for (const name of ["Remove Work laptop", "Remove Synced passkey"]) {
        const remove = screen.getByRole("button", { name }) as HTMLButtonElement;
        expect(remove.disabled).toBe(false);
        expect(describedBy(remove)).not.toContain(rule.id);
      }
    });

    it("opens nothing for a Remove whose read again leaves it the only passkey", async () => {
      const { read, answer } = heldRead(passkeyRows);
      render(() => (
        <PasskeysView
          client={asPasskeys(pk)}
          stepUpClient={asStepUp(su)}
          runPasskeyCeremony={runPasskeyCeremony}
          read={read}
        />
      ));

      const remove = screen.getByRole("button", { name: "Remove Work laptop" });
      remove.focus();
      fireEvent.click(remove);
      expect(remove.getAttribute("aria-busy")).toBe("true");
      answer([passkeyRows[0]!]);
      await waitFor(() => expect(document.activeElement?.textContent).toBe(LAST_PASSKEY));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  describe("the line about the last passkey", () => {
    it("stands while the list loads, so nothing below moves when one passkey lands", async () => {
      pk.list.mockReturnValue(new Promise(() => {}));
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);
      await waitFor(() => expect(pk.list).toHaveBeenCalled());
      expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
      expect(screen.getByText(LAST_PASSKEY)).toBeTruthy();
    });

    it("is not drawn while a list last known to be empty loads again", () => {
      const read: SettingsRead<PasskeySummary[]> = {
        value: () => undefined,
        state: () => "pending",
        failure: () => null,
        settled: () => new Promise(() => {}),
        retry: () => {},
        rows: () => 0,
        write: () => () => {},
      };
      render(() => (
        <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} read={read} />
      ));
      expect(screen.queryByText(LAST_PASSKEY)).toBeNull();
    });

    it("is not drawn under a list that failed to load", async () => {
      pk.list.mockRejectedValue(apiError("PLANTED-list", 500, "internal_error"));
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);
      await screen.findByText("Your passkeys didn't load.", { exact: false });
      expect(screen.queryByText(LAST_PASSKEY)).toBeNull();
    });
  });

  describe("renaming", () => {
    it("opens a named field, focused and filled with the name, its text selected", async () => {
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

      fireEvent.click(await screen.findByRole("button", { name: "Rename Work laptop" }));
      const field = screen.getByRole("textbox", { name: "Passkey name" }) as HTMLInputElement;
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe("Work laptop");
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, "Work laptop".length]);
    });

    it("starts an unnamed passkey's field with the name the list shows", async () => {
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

      fireEvent.click(await screen.findByRole("button", { name: "Rename Synced passkey" }));
      expect(
        (screen.getByRole("textbox", { name: "Passkey name" }) as HTMLInputElement).value,
      ).toBe("Synced passkey");
    });

    it("saves on Enter, through the step-up sheet", async () => {
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      render(() => (
        <PasskeysView
          client={asPasskeys(pk)}
          stepUpClient={asStepUp(su)}
          runPasskeyCeremony={runPasskeyCeremony}
        />
      ));

      fireEvent.click(await screen.findByRole("button", { name: "Rename Work laptop" }));
      const field = screen.getByRole("textbox", { name: "Passkey name" });
      fireEvent.input(field, { target: { value: "Desk laptop" } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(await dialogDescription("Confirm it's you")).toBe(
        "To rename Work laptop, confirm it's you.",
      );
    });

    it("does not save on an Enter that ends a composition", async () => {
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

      fireEvent.click(await screen.findByRole("button", { name: "Rename Work laptop" }));
      const field = screen.getByRole("textbox", { name: "Passkey name" });
      fireEvent.input(field, { target: { value: "机" } });
      fireEvent.keyDown(field, { key: "Enter", isComposing: true });
      await Promise.resolve();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("textbox", { name: "Passkey name" })).toBeTruthy();
    });

    it("cancels on Escape, and puts focus back on the row's Rename", async () => {
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

      fireEvent.click(await screen.findByRole("button", { name: "Rename Work laptop" }));
      const field = screen.getByRole("textbox", { name: "Passkey name" });
      fireEvent.input(field, { target: { value: "Desk laptop" } });
      fireEvent.keyDown(field, { key: "Escape" });
      expect(screen.queryByRole("textbox", { name: "Passkey name" })).toBeNull();
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Rename Work laptop" }),
      );
      expect(screen.getByText("Work laptop")).toBeTruthy();
    });

    it("closes with no step-up when the name is unchanged", async () => {
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

      fireEvent.click(await screen.findByRole("button", { name: "Rename Synced passkey" }));
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Passkey name" }), { key: "Enter" });
      await waitFor(() =>
        expect(screen.queryByRole("textbox", { name: "Passkey name" })).toBeNull(),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Rename Synced passkey" }),
      );
      expect(pk.rename).not.toHaveBeenCalled();
    });

    it("ignores Escape and Enter while its Save is checking", async () => {
      const { read } = heldRead(passkeyRows);
      render(() => (
        <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} read={read} />
      ));

      fireEvent.click(screen.getByRole("button", { name: "Rename Work laptop" }));
      const field = screen.getByRole("textbox", { name: "Passkey name" });
      fireEvent.input(field, { target: { value: "Desk laptop" } });
      fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
      fireEvent.keyDown(field, { key: "Escape" });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(screen.getByRole("textbox", { name: "Passkey name" })).toBe(field);
      expect(screen.getByRole("button", { name: /Checking/ }).getAttribute("aria-busy")).toBe(
        "true",
      );
    });

    it("says it is renamed, and puts focus on the row's Rename", async () => {
      pk.list.mockResolvedValueOnce({ passkeys: passkeyRows });
      pk.list.mockReturnValueOnce(new Promise(() => {}));
      pk.rename.mockResolvedValue({ success: true });
      armPasskeyStepUp(su);
      render(() => (
        <PasskeysView
          client={asPasskeys(pk)}
          stepUpClient={asStepUp(su)}
          runPasskeyCeremony={runPasskeyCeremony}
        />
      ));

      fireEvent.click(await screen.findByRole("button", { name: "Rename Work laptop" }));
      fireEvent.input(screen.getByRole("textbox", { name: "Passkey name" }), {
        target: { value: "Desk laptop" },
      });
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Passkey name" }), { key: "Enter" });
      await useThePasskeyFactor();

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Passkey renamed"));
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Rename Desk laptop" }),
      );
    });
  });

  describe("dates", () => {
    const NOW = Temporal.PlainDateTime.from("2026-11-30T12:00").toZonedDateTime(
      Temporal.Now.timeZoneId(),
    );
    const at = (daysAgo: number) => Math.floor(NOW.epochMilliseconds / 1000) - daysAgo * 86_400;
    const row = (id: string, label: string, lastUsedAt: number | null) => ({
      ...passkeyRows[0]!,
      id,
      label,
      createdAt: at(40) + 37,
      lastUsedAt,
    });

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      vi.setSystemTime(NOW.epochMilliseconds);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("shows the day a passkey was added and how long ago it was used, never a time", async () => {
      pk.list.mockResolvedValue({
        passkeys: [
          row("pk_000000000001", "Today", at(0) + 30),
          row("pk_000000000002", "Yesterday", at(1)),
          row("pk_000000000003", "Days", at(3)),
          row("pk_000000000004", "Weeks", at(15)),
          row("pk_000000000005", "Never", null),
          row("pk_000000000006", "Ahead", at(-1)),
        ],
      });
      render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);
      await screen.findByText("Today");

      const metaOf = (name: string) =>
        screen.getByRole("button", { name: `Rename ${name}` }).closest("li")!.textContent ?? "";
      const added = new Intl.DateTimeFormat(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      }).format((at(40) + 37) * 1000);
      expect(metaOf("Today")).toContain(`Added ${added}`);
      expect(metaOf("Today")).toContain("Last used today");
      expect(metaOf("Yesterday")).toContain("Last used yesterday");
      expect(metaOf("Days")).toContain("Last used 3 days ago");
      expect(metaOf("Weeks")).toContain("Last used 2 weeks ago");
      expect(metaOf("Never")).toContain("Never used");
      expect(metaOf("Ahead")).toContain("Last used today");
      expect(document.querySelector("ul")!.textContent).not.toMatch(/\d{1,2}:\d{2}/);
    });
  });

  describe("after a write", () => {
    it("says a passkey is removed, and puts focus on the heading", async () => {
      pk.list.mockResolvedValueOnce({ passkeys: passkeyRows });
      pk.list.mockReturnValueOnce(new Promise(() => {}));
      pk.delete.mockResolvedValue({ success: true, remaining: 1 });
      armPasskeyStepUp(su);
      render(() => (
        <PasskeysView
          client={asPasskeys(pk)}
          stepUpClient={asStepUp(su)}
          runPasskeyCeremony={runPasskeyCeremony}
        />
      ));

      fireEvent.click(await screen.findByRole("button", { name: "Remove Work laptop" }));
      await useThePasskeyFactor();
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Passkey removed"));
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Passkeys" }));
    });

    it("says nothing when the profile changed before the removal answered", async () => {
      const [profile, setProfile] = createSignal("prof_1");
      let answerDelete: (value: unknown) => void = () => {};
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      pk.delete.mockReturnValue(new Promise((resolve) => (answerDelete = resolve)));
      armPasskeyStepUp(su);
      render(() => (
        <PasskeysView
          client={asPasskeys(pk)}
          stepUpClient={asStepUp(su)}
          profileId={profile()}
          runPasskeyCeremony={runPasskeyCeremony}
        />
      ));

      fireEvent.click(await screen.findByRole("button", { name: "Remove Work laptop" }));
      await useThePasskeyFactor();
      await waitFor(() => expect(pk.delete).toHaveBeenCalled());
      setProfile("prof_2");
      flush();
      answerDelete({ success: true, remaining: 1 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(toast.success).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe(screen.getByRole("heading", { name: "Passkeys" }));
    });

    it("says nothing, and leaves focus, when the profile changed before a rename answered", async () => {
      const [profile, setProfile] = createSignal("prof_1");
      let answerRename: (value: unknown) => void = () => {};
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      pk.rename.mockReturnValue(new Promise((resolve) => (answerRename = resolve)));
      armPasskeyStepUp(su);
      render(() => (
        <PasskeysView
          client={asPasskeys(pk)}
          stepUpClient={asStepUp(su)}
          profileId={profile()}
          runPasskeyCeremony={runPasskeyCeremony}
        />
      ));

      fireEvent.click(await screen.findByRole("button", { name: "Rename Work laptop" }));
      const field = screen.getByRole("textbox", { name: "Passkey name" });
      fireEvent.input(field, { target: { value: "Desk laptop" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await useThePasskeyFactor();
      await waitFor(() => expect(pk.rename).toHaveBeenCalled());
      setProfile("prof_2");
      flush();
      answerRename({ success: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(toast.success).not.toHaveBeenCalled();
      expect(document.activeElement?.getAttribute("aria-label") ?? "").not.toMatch(/^Rename /);
    });

    it("says nothing when the profile changed before an add answered", async () => {
      const [profile, setProfile] = createSignal("prof_1");
      let answerComplete: (value: unknown) => void = () => {};
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      pk.registerBegin.mockResolvedValue({ challenge: "chal" });
      pk.registerComplete.mockReturnValue(new Promise((resolve) => (answerComplete = resolve)));
      su.emailBegin.mockResolvedValue(LINK_REQUEST);
      su.emailStatus.mockResolvedValue({ status: "complete", token: stepUpToken });
      render(() => (
        <PasskeysView
          client={asPasskeys(pk)}
          stepUpClient={asStepUp(su)}
          profileId={profile()}
          runPasskeyRegistration={vi.fn().mockResolvedValue({ id: "cred_abc" })}
        />
      ));

      fireEvent.click(await screen.findByRole("button", { name: "Add a passkey" }));
      await waitFor(() => screen.getByRole("button", { name: /Email me a link/i }));
      fireEvent.click(screen.getByRole("button", { name: /Email me a link/i }));
      await screen.findByRole("heading", { name: "Check your email" });
      window.dispatchEvent(new Event("focus"));
      flush();
      await waitFor(() => expect(pk.registerComplete).toHaveBeenCalled());
      setProfile("prof_2");
      flush();
      answerComplete({ passkeyId: "pk_ccccccccccccc" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("says nothing when the view has gone before a removal answered", async () => {
      let answerDelete: (value: unknown) => void = () => {};
      pk.list.mockResolvedValue({ passkeys: passkeyRows });
      pk.delete.mockReturnValue(new Promise((resolve) => (answerDelete = resolve)));
      armPasskeyStepUp(su);
      const { unmount } = render(() => (
        <PasskeysView
          client={asPasskeys(pk)}
          stepUpClient={asStepUp(su)}
          profileId="prof_1"
          runPasskeyCeremony={runPasskeyCeremony}
        />
      ));

      fireEvent.click(await screen.findByRole("button", { name: "Remove Work laptop" }));
      await useThePasskeyFactor();
      await waitFor(() => expect(pk.delete).toHaveBeenCalled());
      unmount();
      answerDelete({ success: true, remaining: 1 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(toast.success).not.toHaveBeenCalled();
    });
  });

  it("says so when the account has no passkey, with no rule about the last one", async () => {
    pk.list.mockResolvedValue({ passkeys: [] });
    render(() => <PasskeysView client={asPasskeys(pk)} stepUpClient={asStepUp(su)} />);

    expect(await screen.findByText("You don't have any passkeys yet.")).toBeTruthy();
    expect(screen.queryByText(LAST_PASSKEY)).toBeNull();
  });
});
