import type { RecoveryClient, StepUpClient } from "@osn/client";
import { epochMilliseconds } from "@shared/temporal/now";
import type { AuthenticationResponseJSON } from "@simplewebauthn/browser";
import { render, cleanup, screen, fireEvent, waitFor, within } from "@tools/solid-testing";
import { Loading } from "solid-js";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

import {
  RecoveryCodesView,
  recoveryCodesFileName,
  type UnsavedCodes,
} from "../src/RecoveryCodesView";
import { dialogDescription } from "./helpers/dialog";
import { WAIT, alertsText, apiError } from "./helpers/errors";
import { exitThatNeverEnds } from "./helpers/motion";

interface ClientStub {
  generateRecoveryCodes: ReturnType<typeof vi.fn>;
  getRecoveryCodesStatus: ReturnType<typeof vi.fn>;
  loginWithRecoveryCode: ReturnType<typeof vi.fn>;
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
    generateRecoveryCodes: vi.fn(),
    getRecoveryCodesStatus: vi.fn().mockResolvedValue({ active: 0, total: 0, generatedAt: null }),
    loginWithRecoveryCode: vi.fn(),
  };
}

function makeStepUpStub(): StepUpStub {
  return {
    passkeyBegin: vi.fn().mockResolvedValue({ options: { challenge: "c" } }),
    passkeyComplete: vi.fn().mockResolvedValue({
      token: "su_tok",
      expiresAt: Math.floor(epochMilliseconds() / 1000) + 300,
    }),
    emailBegin: vi.fn(),
    emailStatus: vi.fn(),
    emailResend: vi.fn(),
  };
}

const asClient = (s: ClientStub): RecoveryClient => s as unknown as RecoveryClient;
const asStepUp = (s: StepUpStub): StepUpClient => s as unknown as StepUpClient;

const assertion: AuthenticationResponseJSON = {
  id: "cred",
  rawId: "cred",
  response: {
    clientDataJSON: "Y2xpZW50RGF0YQ",
    authenticatorData: "YXV0aERhdGE",
    signature: "c2ln",
  },
  clientExtensionResults: {},
  type: "public-key",
};

const sampleCodes = [
  "abcd-1234-5678-ef00-0123-4567-89ab-cdef",
  "1111-2222-3333-4444-5555-6666-7777-8888",
  "dead-beef-cafe-0000-1111-2222-3333-4444",
  "aaaa-bbbb-cccc-dddd-eeee-ffff-0000-1111",
  "0000-1111-2222-3333-4444-5555-6666-7777",
  "4444-5555-6666-7777-8888-9999-aaaa-bbbb",
  "8888-9999-aaaa-bbbb-cccc-dddd-eeee-ffff",
  "cccc-dddd-eeee-ffff-0000-1111-2222-3333",
  "0123-4567-89ab-cdef-fedc-ba98-7654-3210",
  "fedc-ba98-7654-3210-0123-4567-89ab-cdef",
];

let stub: ClientStub;
let stepUp: StepUpStub;

function renderView(extra: Record<string, unknown> = {}) {
  return render(() => (
    <RecoveryCodesView
      client={asClient(stub)}
      stepUpClient={asStepUp(stepUp)}
      runPasskeyCeremony={async () => assertion}
      productName="Musubi"
      {...extra}
    />
  ));
}

function stubClipboard(clipboard: { writeText: (text: string) => Promise<void> } | undefined) {
  const own = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  return () => {
    if (own) Object.defineProperty(navigator, "clipboard", own);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  };
}

async function usePasskey() {
  fireEvent.click(await screen.findByRole("button", { name: "Use passkey" }));
}

async function clickGenerate(name: RegExp = /Generate recovery codes/i) {
  const button = await waitFor(() => {
    const b = screen.getByRole("button", { name }) as HTMLButtonElement;
    if (b.disabled) throw new Error("still loading");
    return b;
  });
  fireEvent.click(button);
}

describe("RecoveryCodesView", () => {
  beforeEach(() => {
    stub = makeClientStub();
    stepUp = makeStepUpStub();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows the remaining count and creation date when a set exists", async () => {
    stub.getRecoveryCodesStatus.mockResolvedValue({
      active: 7,
      total: 10,
      generatedAt: 1_750_000_000,
    });
    renderView();
    await waitFor(() => {
      expect(screen.getByText(/7 of 10 codes unused/i)).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /Generate new codes/i })).toBeTruthy();
  });

  it("runs the step-up ceremony and forwards the minted token", async () => {
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    renderView();

    await clickGenerate();
    await usePasskey();
    await waitFor(() => {
      for (const code of sampleCodes) {
        expect(screen.getByText(code)).toBeTruthy();
      }
    });

    expect(stepUp.passkeyBegin).toHaveBeenCalledWith();
    expect(stub.generateRecoveryCodes).toHaveBeenCalledWith({
      stepUpToken: "su_tok",
    });
  });

  it("asks for confirmation before rotating an existing set (cancel leaves it untouched)", async () => {
    stub.getRecoveryCodesStatus.mockResolvedValue({
      active: 10,
      total: 10,
      generatedAt: 1_750_000_000,
    });
    renderView();

    await clickGenerate(/Generate new codes/i);
    await waitFor(() => expect(screen.getByText(/Generate a new set\?/i)).toBeTruthy());
    expect(stepUp.passkeyBegin).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
    expect(stepUp.passkeyBegin).not.toHaveBeenCalled();
    expect(stub.generateRecoveryCodes).not.toHaveBeenCalled();
  });

  it("puts Cancel first in the rotation dialog's footer, beside Generate new set", async () => {
    stub.getRecoveryCodesStatus.mockResolvedValue({
      active: 10,
      total: 10,
      generatedAt: 1_750_000_000,
    });
    renderView();
    await clickGenerate(/Generate new codes/i);
    const title = await screen.findByRole("heading", { name: "Generate a new set?" });
    expect(title.parentElement!.querySelectorAll("button")).toHaveLength(0);
    const cancel = screen.getByRole("button", { name: /^Cancel$/ });
    expect([...cancel.parentElement!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(
      ["Cancel", "Generate new set"],
    );
    const line = document.getElementById(cancel.getAttribute("aria-describedby") ?? "");
    expect(line?.textContent).toContain("stop working immediately");
    expect(line?.textContent).toContain("confirm it's you");
  });

  it("says why on the step-up sheet before a new set is generated", async () => {
    stub.getRecoveryCodesStatus.mockResolvedValue({
      active: 10,
      total: 10,
      generatedAt: 1_750_000_000,
    });
    renderView();
    await clickGenerate(/Generate new codes/i);
    fireEvent.click(await screen.findByRole("button", { name: /Generate new set/i }));
    expect(await dialogDescription("Confirm it's you")).toBe(
      "To generate recovery codes, confirm it's you.",
    );
  });

  it("opens the step-up sheet from the rotation dialog, and Escape leaves the set untouched", async () => {
    stub.getRecoveryCodesStatus.mockResolvedValue({
      active: 10,
      total: 10,
      generatedAt: 1_750_000_000,
    });
    renderView();

    await clickGenerate(/Generate new codes/i);
    fireEvent.click(await screen.findByRole("button", { name: /Generate new set/i }));
    const sheet = await screen.findByRole("dialog", { name: "Confirm it's you" });
    expect(within(sheet).getByRole("button", { name: "Use passkey" })).toBeTruthy();
    fireEvent.keyDown(sheet, { key: "Escape" });

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Confirm it's you" })).toBeNull(),
    );
    const generate = screen.getByRole("button", {
      name: /Generate new codes/i,
    }) as HTMLButtonElement;
    await waitFor(() => expect(generate.disabled).toBe(false));
    expect(stepUp.passkeyBegin).not.toHaveBeenCalled();
    expect(stub.generateRecoveryCodes).not.toHaveBeenCalled();
  });

  it("keeps the generate button busy, not disabled, while it generates", async () => {
    stub.generateRecoveryCodes.mockReturnValue(new Promise(() => {}));
    renderView();
    await clickGenerate();
    await usePasskey();
    const generating = await screen.findByRole("button", { name: "Generating…" });
    expect(generating.getAttribute("aria-busy")).toBe("true");
    expect((generating as HTMLButtonElement).disabled).toBe(false);
  });

  it("Done button is disabled until the 'I've saved' checkbox is ticked", async () => {
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    renderView();

    await clickGenerate();
    await usePasskey();
    await waitFor(() => screen.getByRole("button", { name: /^Done$/ }));

    const done = screen.getByRole("button", { name: /^Done$/ }) as HTMLButtonElement;
    expect(done.disabled).toBe(true);

    const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(done.disabled).toBe(false);
  });

  it("names the downloaded file after the product it is rendered for", async () => {
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:codes");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    renderView({ productName: "Acme" });

    await clickGenerate();
    await usePasskey();
    await waitFor(() => screen.getByText(sampleCodes[0]!));
    fireEvent.click(screen.getByRole("button", { name: /Download \.txt/ }));

    expect(saved).toEqual(["acme-recovery-codes.txt"]);
  });

  it("clears the displayed codes and fires onSaved after acknowledge", async () => {
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    const onSaved = vi.fn();
    renderView({ onSaved });

    await clickGenerate();
    await usePasskey();
    await waitFor(() => screen.getByText(sampleCodes[0]!));

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /^Done$/ }));

    await waitFor(() => {
      expect(screen.queryByText(sampleCodes[0]!)).toBeNull();
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("says Copied for two seconds, and again, as a new message, on a second press", async () => {
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    const writeText = vi.fn().mockResolvedValue(undefined);
    const restore = stubClipboard({ writeText });
    try {
      renderView();
      await clickGenerate();
      await usePasskey();
      await waitFor(() => screen.getByText(sampleCodes[0]!));
      const region = screen.getByRole("status");

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      await vi.advanceTimersByTimeAsync(0);
      expect(region.textContent).toBe("Copied");
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      await vi.advanceTimersByTimeAsync(0);
      expect(region.textContent).toBe("Copied\u00a0");
      await vi.advanceTimersByTimeAsync(1999);
      expect(region.textContent).toBe("Copied\u00a0");
      await vi.advanceTimersByTimeAsync(1);
      expect(region.textContent).toBe("");
      expect(writeText).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      restore();
    }
  });

  it("says a copy failed where the browser has no clipboard API", async () => {
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    const restore = stubClipboard(undefined);
    try {
      renderView();
      await clickGenerate();
      await usePasskey();
      await waitFor(() => screen.getByText(sampleCodes[0]!));
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Couldn't copy the codes.");
      expect(screen.getByRole("status").textContent).toBe("");
    } finally {
      restore();
    }
  });

  it("says nothing for a copy that lands after its codes have gone", async () => {
    stub.generateRecoveryCodes.mockImplementation(async () => ({ codes: [...sampleCodes] }));
    let land!: () => void;
    const restore = stubClipboard({
      writeText: () => new Promise<void>((resolve) => (land = resolve)),
    });
    try {
      renderView();
      await clickGenerate();
      await usePasskey();
      await waitFor(() => screen.getByText(sampleCodes[0]!));
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: /^Done$/ }));
      await clickGenerate();
      await usePasskey();
      await waitFor(() => screen.getByText(sampleCodes[0]!));
      land();
      await Promise.resolve();
      await Promise.resolve();
      expect(screen.getByRole("status").textContent).toBe("");
    } finally {
      restore();
    }
  });

  it("answers Leave once the sheet has gone, and after the fallback where its exit never ends", async () => {
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    let unsaved: UnsavedCodes | null = null;
    renderView({ onUnsavedChange: (u: UnsavedCodes | null) => (unsaved = u) });
    await clickGenerate();
    await usePasskey();
    await waitFor(() => screen.getByText(sampleCodes[0]!));
    expect(unsaved).not.toBeNull();

    const first = unsaved!.askToLeave();
    fireEvent.click(await screen.findByRole("button", { name: "Leave" }));
    await expect(first).resolves.toBe(true);

    const stop = exitThatNeverEnds();
    try {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      let answered: boolean | undefined;
      void unsaved!.askToLeave().then((leave) => (answered = leave));
      await vi.advanceTimersByTimeAsync(0);
      fireEvent.click(screen.getByRole("button", { name: "Leave" }));
      await expect(unsaved!.askToLeave()).resolves.toBe(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(answered).toBeUndefined();
      await vi.advanceTimersByTimeAsync(300);
      expect(answered).toBe(true);
    } finally {
      vi.useRealTimers();
      stop();
    }
  });

  it("reads a refused generate as the map's sentence above the button, and renders no codes", async () => {
    stub.generateRecoveryCodes.mockRejectedValue(apiError("PLANTED-generate", 429, "rate_limited"));
    renderView();

    await clickGenerate();
    await usePasskey();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(WAIT);
    expect(alertsText()).not.toContain("PLANTED");
    const button = screen.getByRole("button", { name: /Generate/ });
    expect(alert.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(sampleCodes[0]!)).toBeNull();
  });

  it("reads a thrown value that is not an error as the general sentence", async () => {
    stub.generateRecoveryCodes.mockRejectedValue("PLANTED-network");
    renderView();

    await clickGenerate();
    await usePasskey();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Something went wrong. Try again.");
    expect(alertsText()).not.toContain("PLANTED");
  });

  it("still allows generating when the status read fails", async () => {
    stub.getRecoveryCodesStatus.mockRejectedValue(new Error("offline"));
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    renderView();

    await waitFor(() => {
      expect(screen.getByText(/Your recovery codes didn't load/i)).toBeTruthy();
    });
    await clickGenerate();
    await waitFor(() => screen.getByRole("button", { name: /Generate new set/i }));
    fireEvent.click(screen.getByRole("button", { name: /Generate new set/i }));
    await usePasskey();
    await waitFor(() => screen.getByText(sampleCodes[0]!));
  });

  it("still warns before rotating when the status read fails", async () => {
    stub.getRecoveryCodesStatus.mockRejectedValue(new Error("offline"));
    renderView();

    await waitFor(() => {
      expect(screen.getByText(/Your recovery codes didn't load/i)).toBeTruthy();
    });
    await clickGenerate();
    await waitFor(() => expect(screen.getByText(/Generate a new set\?/i)).toBeTruthy());

    expect(stepUp.passkeyBegin).not.toHaveBeenCalled();
    expect(stub.generateRecoveryCodes).not.toHaveBeenCalled();
  });

  it("says a failed status read in its place, with a Try again, and keeps the panel", async () => {
    stub.getRecoveryCodesStatus
      .mockRejectedValueOnce(apiError("PLANTED-status", 503, "unavailable"))
      .mockResolvedValue({ active: 4, total: 10, generatedAt: 1_750_000_000 });
    render(() => (
      <Loading fallback={<p>HOST FALLBACK</p>}>
        <RecoveryCodesView
          client={asClient(stub)}
          stepUpClient={asStepUp(stepUp)}
          runPasskeyCeremony={async () => assertion}
          productName="Musubi"
        />
      </Loading>
    ));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Your recovery codes didn't load.");
    expect(alertsText()).not.toContain("PLANTED");
    expect(screen.queryByText("HOST FALLBACK")).toBeNull();
    expect(screen.getByRole("button", { name: /Generate/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText(/4 of 10 codes unused/)).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("holds the generate button until the status read settles", async () => {
    let release: (v: {
      active: number;
      total: number;
      generatedAt: number | null;
    }) => void = () => {};
    stub.getRecoveryCodesStatus.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    renderView();

    const button = await waitFor(
      () => screen.getByRole("button", { name: /Checking/i }) as HTMLButtonElement,
    );
    expect(button.disabled).toBe(true);
    const region = document.querySelector('[aria-busy="true"]');
    expect(region?.querySelector('[aria-hidden="true"]')).toBeTruthy();

    release({ active: 0, total: 0, generatedAt: null });
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.getByText(/You don't have any recovery codes yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Generate recovery codes/i })).toBeTruthy();
  });
});

describe("RecoveryCodesView — under a host's Loading", () => {
  beforeEach(() => {
    stub = makeClientStub();
    stepUp = makeStepUpStub();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function renderInLoading() {
    render(() => (
      <Loading fallback={<p>HOST FALLBACK</p>}>
        <RecoveryCodesView
          client={asClient(stub)}
          stepUpClient={asStepUp(stepUp)}
          runPasskeyCeremony={async () => assertion}
          productName="Musubi"
        />
      </Loading>
    ));
  }

  it("holds its place while the first status read is out", async () => {
    stub.getRecoveryCodesStatus.mockReturnValue(new Promise(() => {}));
    renderInLoading();
    await waitFor(() => expect(stub.getRecoveryCodesStatus).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText("HOST FALLBACK")).toBeNull();
    expect(screen.getByRole("button", { name: /Checking/i })).toBeTruthy();
  });

  it("never shows the old set's count after a new set, and holds its place until the new one lands", async () => {
    stub.getRecoveryCodesStatus
      .mockResolvedValueOnce({ active: 7, total: 10, generatedAt: 1_750_000_000 })
      .mockReturnValue(new Promise(() => {}));
    stub.generateRecoveryCodes.mockResolvedValue({ codes: sampleCodes });
    renderInLoading();

    await clickGenerate(/Generate new codes/i);
    fireEvent.click(await screen.findByRole("button", { name: /Generate new set/i }));
    await usePasskey();
    await screen.findByText(sampleCodes[0]!);
    await waitFor(() => expect(stub.getRecoveryCodesStatus).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /^Done$/ }));

    await Promise.resolve();
    expect(screen.queryByText("HOST FALLBACK")).toBeNull();
    expect(screen.queryByText(/7 of 10 codes unused/)).toBeNull();
    expect(screen.getByRole("button", { name: /Checking/i })).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"] [aria-hidden="true"]')).toBeTruthy();
    expect(stub.getRecoveryCodesStatus).toHaveBeenCalledTimes(2);
  });
});

describe("recoveryCodesFileName", () => {
  it("joins the words of a name with hyphens, dropping punctuation", () => {
    expect(recoveryCodesFileName("Acme Social!")).toBe("acme-social-recovery-codes.txt");
  });

  it("falls back to a bare name when the name has no ASCII letter or digit", () => {
    expect(recoveryCodesFileName("結び")).toBe("recovery-codes.txt");
  });

  it("keeps an accented letter as its plain form rather than splitting the word", () => {
    expect(recoveryCodesFileName("Müller Café")).toBe("muller-cafe-recovery-codes.txt");
  });
});
