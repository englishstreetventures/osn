// @vitest-environment happy-dom
import type { StepUpClient, TotpClient } from "@osn/client";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from "@shared/toast";
import { Suspense } from "solid-js";

import { dayDate } from "../src/dates";
import { TotpView } from "../src/TotpView";
import { enterCode, expectTied } from "./helpers/code";
import { dialogDescription } from "./helpers/dialog";
import { CODE, WAIT, alertsText, apiError } from "./helpers/errors";
import { withoutAnimations } from "./helpers/motion";

// The step-up sheet closes at once, as under reduced motion, and hands its
// outcome over then (`helpers/motion.ts`).
withoutAnimations();

/**
 * Settings → Authenticator app. The orchestration is what is covered here:
 * the step-up gate on both ceremonies, the one-and-only appearance of the
 * shared secret, and the manual-entry path that has to work for anyone who
 * cannot scan.
 */

interface TotpStub {
  enrollBegin: ReturnType<typeof vi.fn>;
  enrollComplete: ReturnType<typeof vi.fn>;
  disable: ReturnType<typeof vi.fn>;
  status: ReturnType<typeof vi.fn>;
}

interface StepUpStub {
  passkeyBegin: ReturnType<typeof vi.fn>;
  passkeyComplete: ReturnType<typeof vi.fn>;
  emailBegin: ReturnType<typeof vi.fn>;
  emailStatus: ReturnType<typeof vi.fn>;
  emailResend: ReturnType<typeof vi.fn>;
  totpComplete: ReturnType<typeof vi.fn>;
}

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
/** The key as the panel draws it: groups of four, a space between. */
const GROUPED = "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP";
const KEY_LABEL = "Or enter this setup key by hand";
const URI = `otpauth://totp/Musubi:alice@example.com?secret=${SECRET}&issuer=Musubi&algorithm=SHA1&digits=6&period=30`;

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

const notEnrolled = { enrolled: false, label: null, lastUsedAt: null, createdAt: null };
const isEnrolled = {
  enrolled: true,
  label: "iPhone",
  lastUsedAt: 1_700_005_000,
  createdAt: 1_700_000_000,
};

let totp: TotpStub;
let su: StepUpStub;

const asTotp = (s: TotpStub): TotpClient => s as unknown as TotpClient;
const asStepUp = (s: StepUpStub): StepUpClient => s as unknown as StepUpClient;

function mount() {
  render(() => (
    <TotpView
      client={asTotp(totp)}
      stepUpClient={asStepUp(su)}
      runPasskeyCeremony={async () => assertion}
    />
  ));
}

/** Drives the step-up dialog's passkey factor to completion. */
async function passStepUp() {
  await waitFor(() => screen.getByRole("button", { name: /Use passkey/i }));
  fireEvent.click(screen.getByRole("button", { name: /Use passkey/i }));
}

/** Waits for the setup key, as the panel draws it. */
const keyShown = () => waitFor(() => screen.getByText(GROUPED));

/**
 * The key is on screen nowhere, grouped or whole: the page's text with every
 * space taken out holds no run of it.
 */
function expectKeyGone() {
  expect((document.body.textContent ?? "").replace(/\s+/g, "")).not.toContain(SECRET);
}

/** Every accessible name on the page, as a screen reader would read it. */
function accessibleNames(): string[] {
  const names: string[] = [];
  for (const role of [
    "button",
    "group",
    "figure",
    "img",
    "textbox",
    "heading",
    "status",
    "alert",
    "code",
  ]) {
    screen.queryAllByRole(role, {
      name: (name) => {
        names.push(name);
        return true;
      },
    });
  }
  return names;
}

/** Sets `navigator.clipboard` for one test; returns the restore. */
function stubClipboard(clipboard: { writeText: (text: string) => Promise<void> } | undefined) {
  const own = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  return () => {
    if (own) Object.defineProperty(navigator, "clipboard", own);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  };
}

/** A fresh enrolment for each begin, as the server's are. */
const enrolment = () => ({ otpauthUri: URI, totpSecret: SECRET });

/** Opens the setup panel from a status with nothing set up. */
async function openSetup() {
  fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
  await passStepUp();
  return keyShown();
}

/** Types a six-digit code into the segmented input. */
function typeCode(value: string) {
  const boxes = screen.getAllByLabelText(/^Digit \d$/);
  for (const [i, ch] of [...value].entries()) {
    fireEvent.input(boxes[i]!, { target: { value: ch } });
  }
}

beforeEach(() => {
  totp = {
    enrollBegin: vi.fn(),
    enrollComplete: vi.fn(),
    disable: vi.fn(),
    status: vi.fn(),
  };
  su = {
    passkeyBegin: vi.fn().mockResolvedValue({ options: { challenge: "abc" } }),
    passkeyComplete: vi.fn().mockResolvedValue({ token: "stpup_x", expiresIn: 300 }),
    emailBegin: vi.fn(),
    emailStatus: vi.fn(),
    emailResend: vi.fn(),
    totpComplete: vi.fn(),
  };
});

afterEach(() => cleanup());

describe("TotpView", () => {
  it("offers enrolment when the account has no authenticator", async () => {
    totp.status.mockResolvedValue(notEnrolled);
    mount();
    expect(await screen.findByRole("button", { name: /Add an authenticator app/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
  });

  it("shows the credential and a remove action when one is enrolled", async () => {
    totp.status.mockResolvedValue(isEnrolled);
    mount();
    await waitFor(() => expect(screen.getByText("iPhone")).toBeTruthy());
    expect(screen.getByRole("button", { name: /^Remove / })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add an authenticator app/i })).toBeNull();
  });

  it("gates enrolment behind a step-up and passes the minted token to enrollBegin", async () => {
    totp.status.mockResolvedValue(notEnrolled);
    totp.enrollBegin.mockResolvedValue({ otpauthUri: URI, totpSecret: SECRET });
    mount();

    fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
    await passStepUp();

    await waitFor(() =>
      expect(totp.enrollBegin).toHaveBeenCalledWith({
        stepUpToken: "stpup_x",
      }),
    );
  });

  // The sheet says why, in one line under its title.
  it("says why on the sheet before an authenticator is added", async () => {
    totp.status.mockResolvedValue(notEnrolled);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
    expect(await dialogDescription("Confirm it's you")).toBe(
      "To add an authenticator app, confirm it's you.",
    );
  });

  it("shows the secret as selectable text beside the QR, not only as a picture", async () => {
    totp.status.mockResolvedValue(notEnrolled);
    totp.enrollBegin.mockResolvedValue({ otpauthUri: URI, totpSecret: SECRET });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
    await passStepUp();

    // The base32 key is the QR's text alternative and the only path for
    // anyone who cannot photograph their own screen: in fours, so it is read
    // and typed a group at a time, inside a figure its caption names.
    const key = await keyShown();
    expect(key.tagName.toLowerCase()).toBe("code");
    expect(key.getAttribute("translate")).toBe("no");
    expect(screen.getByRole("figure", { name: KEY_LABEL }).contains(key)).toBe(true);

    const qr = screen.getByRole("img");
    expect(qr.getAttribute("aria-label")).toMatch(/setup key below/i);
    // The accessible name is read aloud and copied into tooling, so it must
    // never carry the URI — which contains the whole shared secret.
    expect(qr.getAttribute("aria-label")).not.toContain(SECRET);
  });

  it("never renders the secret again once enrolment completes", async () => {
    totp.status.mockResolvedValueOnce(notEnrolled).mockResolvedValue(isEnrolled);
    totp.enrollBegin.mockResolvedValue({ otpauthUri: URI, totpSecret: SECRET });
    totp.enrollComplete.mockResolvedValue({ enrolled: true });
    mount();

    fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
    await passStepUp();
    await keyShown();

    typeCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /^Confirm$/i }));

    await waitFor(() =>
      expect(totp.enrollComplete).toHaveBeenCalledWith({
        code: "123456",
        label: undefined,
      }),
    );
    // `GET /totp/status` does not return the secret, so this is the last
    // moment it could ever be on screen. It must not be.
    await waitFor(() => expect(screen.queryByText(GROUPED)).toBeNull());
    expectKeyGone();
    expect(screen.queryByRole("img")).toBeNull();
    await waitFor(() => expect(screen.getByText("iPhone")).toBeTruthy());
  });

  it.each([
    ["a 400", apiError("PLANTED-totp-confirm"), CODE, "true"],
    ["a 429", apiError("PLANTED-totp-confirm-429", 429, "rate_limited"), WAIT, null],
  ] as const)(
    "keeps the panel on a refused code (%s), the line tied to the boxes",
    async (_, error, sentence, invalid) => {
      totp.status.mockResolvedValue(notEnrolled);
      totp.enrollBegin.mockResolvedValue({ otpauthUri: URI, totpSecret: SECRET });
      totp.enrollComplete.mockRejectedValue(error);
      vi.mocked(toast.error).mockClear();
      mount();

      fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
      await passStepUp();
      await keyShown();
      // The group is named by the label above it.
      const boxes = await enterCode("Code from the app", "000000");
      fireEvent.click(screen.getByRole("button", { name: /^Confirm$/i }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(sentence);
      expect(alertsText()).not.toContain("PLANTED");
      expect(toast.error).not.toHaveBeenCalled();
      expectTied(boxes, alert.id, invalid);
      // The user has already scanned; taking the QR away would force a restart.
      expect(screen.getByText(GROUPED)).toBeTruthy();
    },
  );

  // A read under a host's Suspense boundary would hand the whole boundary to
  // the host's fallback; the view shows its own placeholder instead.
  it("holds its place under a host's Suspense while the status loads", async () => {
    totp.status.mockReturnValue(new Promise(() => {}));
    render(() => (
      <Suspense fallback={<p>HOST FALLBACK</p>}>
        <TotpView
          client={asTotp(totp)}
          stepUpClient={asStepUp(su)}
          runPasskeyCeremony={async () => assertion}
        />
      </Suspense>
    ));
    await waitFor(() => expect(totp.status).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText("HOST FALLBACK")).toBeNull();
    expect(screen.getByRole("heading", { name: "Authenticator app" })).toBeTruthy();
    const region = document.querySelector('[aria-busy="true"]');
    expect(region?.querySelector('[aria-hidden="true"]')).toBeTruthy();
  });

  it("reads a refused start as the map's sentence, with no error toast", async () => {
    totp.status.mockResolvedValue(notEnrolled);
    totp.enrollBegin.mockRejectedValue(apiError("PLANTED-totp-begin", 429, "rate_limited"));
    vi.mocked(toast.error).mockClear();
    mount();

    fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
    await passStepUp();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(WAIT);
    expect(alertsText()).not.toContain("PLANTED");
    expect(toast.error).not.toHaveBeenCalled();
  });

  describe("a status that fails to load", () => {
    it("says so with a Try again that reloads it", async () => {
      totp.status
        .mockRejectedValueOnce(apiError("PLANTED-status", 503, "temporarily_unavailable"))
        .mockResolvedValueOnce(notEnrolled);
      mount();

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Your authenticator app didn't load.");
      expect(alertsText()).not.toContain("PLANTED");
      expect(screen.getByRole("heading", { name: "Authenticator app" })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await screen.findByRole("button", { name: /Add an authenticator app/i });
      expect(totp.status).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("says to check the connection when the request never arrived", async () => {
      totp.status.mockRejectedValue(apiError("PLANTED-status-0", 0, "network"));
      mount();
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "We couldn't connect. Check your connection and try again.",
      );
    });
  });

  it("drops the secret when the user cancels enrolment", async () => {
    totp.status.mockResolvedValue(notEnrolled);
    totp.enrollBegin.mockResolvedValue({ otpauthUri: URI, totpSecret: SECRET });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
    await passStepUp();
    await keyShown();

    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    await waitFor(() => expect(screen.queryByText(GROUPED)).toBeNull());
    expectKeyGone();
  });

  it("sends the optional label when the user names the device", async () => {
    totp.status.mockResolvedValueOnce(notEnrolled).mockResolvedValue(isEnrolled);
    totp.enrollBegin.mockResolvedValue({ otpauthUri: URI, totpSecret: SECRET });
    totp.enrollComplete.mockResolvedValue({ enrolled: true });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /Add an authenticator app/i }));
    await passStepUp();
    await keyShown();

    fireEvent.input(screen.getByLabelText(/Name this device/i), { target: { value: "  Pixel  " } });
    typeCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /^Confirm$/i }));

    await waitFor(() =>
      expect(totp.enrollComplete).toHaveBeenCalledWith({
        code: "123456",
        label: "Pixel",
      }),
    );
  });

  it("gates removal behind the step-up sheet", async () => {
    totp.status.mockResolvedValueOnce(isEnrolled).mockResolvedValue(notEnrolled);
    totp.disable.mockResolvedValue({ disabled: true });
    mount();

    await waitFor(() => screen.getByRole("button", { name: /^Remove / }));
    fireEvent.click(screen.getByRole("button", { name: /^Remove / }));
    await passStepUp();

    await waitFor(() => expect(totp.disable).toHaveBeenCalledWith({ stepUpToken: "stpup_x" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Add an authenticator app/i })).toBeTruthy(),
    );
  });

  it("asks before a removal in the step-up sheet, named and described by the removal, never window.confirm", async () => {
    totp.status.mockResolvedValue(isEnrolled);
    const confirm = vi.fn(() => true);
    window.confirm = confirm;
    mount();

    await waitFor(() => screen.getByRole("button", { name: "Remove iPhone" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove iPhone" }));

    const sheet = await waitFor(() => screen.getByRole("dialog", { name: "Remove iPhone?" }));
    const described = (sheet.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(described).toContain("You'll lose it as a way back into your account.");
    expect(confirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(su.passkeyBegin).not.toHaveBeenCalled();
    expect(totp.disable).not.toHaveBeenCalled();
  });

  it("names an unnamed app's removal after the app", async () => {
    totp.status.mockResolvedValue({ ...isEnrolled, label: null });
    mount();
    const remove = await waitFor(() =>
      screen.getByRole("button", { name: "Remove Authenticator app" }),
    );
    expect(remove.textContent).toBe("Remove");
  });

  describe("the setup key's Copy", () => {
    it("puts the key on the clipboard without its spaces, and says Copied beside the button", async () => {
      totp.status.mockResolvedValue(notEnrolled);
      totp.enrollBegin.mockImplementation(async () => enrolment());
      const writeText = vi.fn().mockResolvedValue(undefined);
      const restore = stubClipboard({ writeText });
      try {
        mount();
        await openSetup();
        const copy = screen.getByRole("button", { name: "Copy setup key" });
        // The words seen are the words heard first.
        expect(copy.textContent).toBe("Copy");
        const region = within(screen.getByRole("figure", { name: KEY_LABEL })).getByRole("status");
        expect(region.textContent).toBe("");

        fireEvent.click(copy);
        await waitFor(() => expect(region.textContent).toBe("Copied"));
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(writeText).toHaveBeenCalledWith(SECRET);
        // Read aloud and copied into tooling: no name carries the key, in any form.
        expect(accessibleNames().join("|").replace(/\s+/g, "")).not.toContain(SECRET);
      } finally {
        restore();
      }
    });

    it("says the copy failed, and not Copied, where the browser has no clipboard", async () => {
      totp.status.mockResolvedValue(notEnrolled);
      totp.enrollBegin.mockImplementation(async () => enrolment());
      const restore = stubClipboard(undefined);
      try {
        mount();
        await openSetup();
        fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toContain("Couldn't copy the setup key. Copy it by hand.");
        const figure = screen.getByRole("figure", { name: KEY_LABEL });
        expect(within(figure).getByRole("status").textContent).toBe("");
      } finally {
        restore();
      }
    });

    it.each([
      ["Copied, before Cancel", "lands", false],
      ["a write that lands after Cancel", "lands", true],
      ["a refusal that lands after Cancel", "refused", true],
    ] as const)("leaves nothing of %s on the next setup panel", async (_, outcome, late) => {
      totp.status.mockResolvedValue(notEnrolled);
      totp.enrollBegin.mockImplementation(async () => enrolment());
      let settle!: () => void;
      const restore = stubClipboard({
        writeText: () =>
          new Promise<void>((resolve, reject) => {
            settle = () => (outcome === "lands" ? resolve() : reject(new Error("denied")));
            if (!late) settle();
          }),
      });
      try {
        mount();
        await openSetup();
        fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
        // Landed at once, or still out.
        await waitFor(() =>
          expect(screen.getByRole("status").textContent).toBe(late ? "" : "Copied"),
        );
        fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
        await waitFor(() => expect(screen.queryByText(GROUPED)).toBeNull());
        if (late) settle();
        await Promise.resolve();

        await openSetup();
        const figure = screen.getByRole("figure", { name: KEY_LABEL });
        expect(within(figure).getByRole("status").textContent).toBe("");
        expect(screen.queryByText(/Couldn't copy/)).toBeNull();
      } finally {
        restore();
      }
    });

    it("says nothing on the next panel for a write from the last one that lands there", async () => {
      totp.status.mockResolvedValue(notEnrolled);
      totp.enrollBegin.mockImplementation(async () => enrolment());
      const lands: (() => void)[] = [];
      const restore = stubClipboard({
        writeText: () => new Promise<void>((resolve) => lands.push(resolve)),
      });
      try {
        mount();
        await openSetup();
        fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
        fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
        await waitFor(() => expect(screen.queryByText(GROUPED)).toBeNull());
        await openSetup();
        // The first panel's write lands while the second is on screen.
        lands[0]!();
        await Promise.resolve();
        await Promise.resolve();
        expect(screen.getByRole("status").textContent).toBe("");
      } finally {
        restore();
      }
    });

    it("speaks only for the latest of two presses whose writes are out", async () => {
      totp.status.mockResolvedValue(notEnrolled);
      totp.enrollBegin.mockImplementation(async () => enrolment());
      const lands: (() => void)[] = [];
      const restore = stubClipboard({
        writeText: () => new Promise<void>((resolve) => lands.push(resolve)),
      });
      try {
        mount();
        await openSetup();
        const copy = screen.getByRole("button", { name: "Copy setup key" });
        fireEvent.click(copy);
        fireEvent.click(copy);
        const region = screen.getByRole("status");
        // The first press's write lands after the second press: it says nothing.
        lands[0]!();
        await Promise.resolve();
        await Promise.resolve();
        expect(region.textContent).toBe("");
        lands[1]!();
        await waitFor(() => expect(region.textContent).toBe("Copied"));
      } finally {
        restore();
      }
    });

    it("says a second panel's first Copied as a new message", async () => {
      totp.status.mockResolvedValue(notEnrolled);
      totp.enrollBegin.mockImplementation(async () => enrolment());
      const restore = stubClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
      try {
        mount();
        await openSetup();
        fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
        await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied"));
        fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
        await waitFor(() => expect(screen.queryByText(GROUPED)).toBeNull());
        await openSetup();
        fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
        // VoiceOver skips a message the same as the last it read.
        await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied\u00a0"));
      } finally {
        restore();
      }
    });

    it.each([
      ["as the panel shows it, in lower case", ` ${GROUPED.toLowerCase()} `],
      ["with hyphens between the groups", (SECRET.match(/.{4}/g) ?? []).join("-")],
      ["among other words", `My key ${SECRET} here`],
      // A drag from the caption into the key, cut to the field's 64 characters:
      // 26 of the key's 32 characters.
      ["cut short after its caption", `${KEY_LABEL} ${GROUPED}`.slice(0, 64)],
      ["with underscores between the groups", (SECRET.match(/.{4}/g) ?? []).join("_")],
      ["with zero-width spaces between the groups", (SECRET.match(/.{4}/g) ?? []).join("\u200b")],
    ])("refuses a device name that holds the key %s, under the name field", async (_, typed) => {
      totp.status.mockResolvedValue(notEnrolled);
      totp.enrollBegin.mockImplementation(async () => enrolment());
      totp.enrollComplete.mockReturnValue(new Promise(() => {}));
      mount();
      await openSetup();
      const name = screen.getByLabelText(/Name this device/i);
      fireEvent.input(name, { target: { value: typed } });
      typeCode("123456");
      fireEvent.click(screen.getByRole("button", { name: /^Confirm$/i }));

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "That's your setup key. Name the device, or leave this blank.",
      );
      expect(name.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
      expect(name.getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(name);
      expect(totp.enrollComplete).not.toHaveBeenCalled();
      // The line goes as the name is changed, and the fixed name goes through.
      fireEvent.input(name, { target: { value: "Pixel" } });
      expect(screen.queryByRole("alert")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /^Confirm$/i }));
      await waitFor(() =>
        expect(totp.enrollComplete).toHaveBeenCalledWith({ code: "123456", label: "Pixel" }),
      );
    });
  });

  describe("the set-up row's dates, in the passkey rows' words", () => {
    // Used at noon three calendar days ago, so "3 days ago" holds across a
    // change of the clocks.
    const today = new Date();
    const threeDaysAgo = Math.floor(
      new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3, 12).getTime() / 1000,
    );
    /** The row's words: its name and the meta lines under it. */
    const rowText = async () => {
      const name = await waitFor(() => screen.getByText("iPhone"));
      return name.parentElement?.textContent ?? "";
    };

    it("says the day it was added and how many days since it was used", async () => {
      totp.status.mockResolvedValue({ ...isEnrolled, lastUsedAt: threeDaysAgo });
      mount();
      const text = await rowText();
      expect(text).toContain(`Added ${dayDate(isEnrolled.createdAt)}`);
      expect(text).toContain("Last used 3 days ago");
      expect(text).not.toMatch(/\d{1,2}:\d{2}/);
    });

    it("says Never used for an app never used", async () => {
      totp.status.mockResolvedValue({ ...isEnrolled, lastUsedAt: null });
      mount();
      const text = await rowText();
      expect(text).toContain("Never used");
      expect(text).not.toContain("Last used");
    });

    it("leaves the Added line out, never 'Added never', when the day is unknown", async () => {
      totp.status.mockResolvedValue({ ...isEnrolled, createdAt: null, lastUsedAt: threeDaysAgo });
      mount();
      const text = await rowText();
      expect(text).not.toContain("Added");
      expect(text).not.toContain("never");
      expect(text).toContain("Last used 3 days ago");
    });
  });
});
