import { AuthContext } from "@osn/client/solid";
import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

/**
 * Musubi's sign-in and recovery sign-in, walked in a real browser: `AuthDialogs`
 * with the real `@osn/auth-ui` `SignIn` and `RecoveryLoginForm` inside,
 * against login, recovery and registration clients this file answers for.
 *
 * Each case is one of #2050's checks:
 *
 * - an error line goes when the view changes and when the person types;
 * - each view change leaves focus in the new view's first field, its action
 *   where it has none, and never on `<body>`;
 * - a refused code empties the code field;
 * - with a recovery session held, Cancel, Escape and a press outside ask
 *   before leaving it, focus moving outside asks nothing, and Leave closes
 *   the dialog without ending the cookie's session;
 * - Leave, Start again and the dialog closing under a held session each end
 *   that session by its own token, the renewed one after a renewal; nothing
 *   ends one after a passkey is added or on Back from a view holding none;
 * - once a passkey is added the screen says "Passkey added", and sign-in opens
 *   with the identifier filled in;
 * - the recovery chooser's action is "Email me a link", and the recovery-code
 *   field is a code field;
 * - a browser that cannot use passkeys is told so plainly, in both places;
 * - each screen at 320px and 768px, light and dark, written under the
 *   gitignored `e2e-artifacts/musubi-signin/`.
 */

const hoisted = vi.hoisted(() => ({
  login: { passkeyBegin: vi.fn(), passkeyComplete: vi.fn() },
  recovery: {
    loginWithRecoveryCode: vi.fn(),
    emailRecoveryBegin: vi.fn(),
    emailRecoveryStatus: vi.fn(),
    emailRecoveryResend: vi.fn(),
    totpRecoveryComplete: vi.fn(),
    endRecoverySession: vi.fn(),
  },
  registration: {
    passkeyRegisterBegin: vi.fn(),
    passkeyRegisterComplete: vi.fn(),
  },
  startRegistration: vi.fn(),
  webauthnSupported: true,
}));

vi.mock("../../src/lib/authClients", () => ({
  loginClient: hoisted.login,
  recoveryClient: hoisted.recovery,
  registrationClient: hoisted.registration,
}));

vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// The passkey prompt and the browser's support for it are the browser's; this
// file answers for both.
vi.mock("@simplewebauthn/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@simplewebauthn/browser")>()),
  browserSupportsWebAuthn: () => hoisted.webauthnSupported,
  startRegistration: hoisted.startRegistration,
}));

import { SignIn } from "@osn/auth-ui/SignIn";
import { Dialog } from "@shared/ui/ui/dialog";

import { AuthDialogs } from "../../src/components/AuthDialogs";
import { ResponsiveDialogContent } from "../../src/components/ResponsiveDialogContent";

/** Relative to this file: the repository's `e2e-artifacts/`. */
const SHOTS = "../../../../e2e-artifacts/musubi-signin";

const SIGN_IN = "Sign in to Musubi";
const RECOVER = "Recover your account";

/** A refusal as `@osn/client` throws one, with text that must never show. */
const refused = (status = 400, code = "invalid_request") =>
  Object.assign(new Error("PLANTED"), { status, code });

/** A restricted recovery session, `ms` from its end. */
const restricted = (ms = 600_000) => ({
  session: {
    accessToken: "acc_recovery",
    idToken: null,
    expiresAt: Date.now() + ms,
    scopes: [],
  },
  profile: {
    id: "usr_000000000001",
    handle: "ada",
    email: "ada@example.com",
    displayName: null,
    avatarUrl: null,
  },
});

const adoptSession = vi.fn(async () => {});
const refreshHeldSession = vi.fn();
const logout = vi.fn(async () => {});

function signedOut() {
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
    session: resource(null),
    profiles: resource(null),
    activeProfileId: () => null,
    adoptSession,
    refreshHeldSession,
    logout,
  };
}

/** The shell's sign-in flag, as `ShellDialogs` keeps it. */
function mount() {
  const [open, setOpen] = createSignal(true);
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext.Provider value={signedOut() as any}>
      <AuthDialogs
        showRegister={false}
        onShowRegisterChange={() => {}}
        showSignIn={open()}
        onShowSignInChange={setOpen}
      />
    </AuthContext.Provider>
  ));
  return { open, setOpen };
}

const sheet = (name: string) => waitFor(() => screen.getByRole("dialog", { name }));

/** Waits for the dialog's own motion to end; a Resend's wait fill runs on. */
async function settle() {
  const ending = document.getAnimations().filter((a) => {
    const end = a.effect?.getComputedTiming().endTime;
    return typeof end === "number" && Number.isFinite(end) && end <= 5_000;
  });
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

/** The scrim behind `dialog`, which Kobalte draws just before it. */
function scrimOf(dialog: HTMLElement): HTMLElement {
  const scrim = dialog.previousElementSibling;
  if (!(scrim instanceof HTMLElement) || getComputedStyle(scrim).position !== "fixed") {
    throw new Error("no scrim before the sheet");
  }
  return scrim;
}

/** The buttons in the footer Cancel sits in, by name, in order. */
function footerRow(dialog: HTMLElement): string[] {
  const cancel = within(dialog).getByRole("button", { name: "Cancel" });
  return [...cancel.parentElement!.querySelectorAll("button")].map((b) => b.textContent ?? "");
}

const button = (dialog: HTMLElement, name: string | RegExp) =>
  within(dialog).getByRole("button", { name });
const field = (dialog: HTMLElement, label: string) =>
  within(dialog).getByLabelText(label) as HTMLInputElement;
const boxes = (dialog: HTMLElement) =>
  within(dialog).getAllByLabelText(/^Digit \d$/) as HTMLInputElement[];

async function openRecovery() {
  const dialog = await sheet(SIGN_IN);
  await userEvent.click(button(dialog, "Lost your passkey?"));
  return sheet(RECOVER);
}

async function typeCode(dialog: HTMLElement, code: string) {
  await userEvent.click(boxes(dialog)[0]!);
  await userEvent.keyboard(code);
}

/**
 * Authenticator recovery through to the enrolment step, the session ending
 * `ms` after the server grants it.
 */
async function reachEnrolment(identifier = "@ada", ms = 600_000) {
  hoisted.recovery.totpRecoveryComplete.mockImplementation(async () => restricted(ms));
  const dialog = await openRecovery();
  await userEvent.click(button(dialog, "Use your authenticator app"));
  await userEvent.fill(field(dialog, "Email or @handle"), identifier);
  await typeCode(dialog, "654321");
  await userEvent.click(button(dialog, "Continue"));
  await within(dialog).findByRole("heading", { name: "Add a passkey to get back in" });
  return dialog;
}

const conditional = PublicKeyCredential.isConditionalMediationAvailable;

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.webauthnSupported = true;
  // As in the `musubi-recovery` flow: no passkey autofill runs in the
  // background, where it would spend the mocks the cases set.
  PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
  hoisted.registration.passkeyRegisterBegin.mockResolvedValue({ challenge: "c" });
  hoisted.registration.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });
  hoisted.startRegistration.mockResolvedValue({ id: "cred" });
  hoisted.recovery.emailRecoveryStatus.mockResolvedValue({ status: "pending", pairingCode: "47" });
  hoisted.recovery.endRecoverySession.mockResolvedValue(undefined);
});

afterEach(async () => {
  cleanup();
  // The page's storage outlives this file's frame: a recovery wait left in it
  // would open sign-in on its recovery view for the files after this one.
  sessionStorage.clear();
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  PublicKeyCredential.isConditionalMediationAvailable = conditional;
  delete (window as { turnstile?: unknown }).turnstile;
  await page.viewport(414, 896);
});

describe("an error line", () => {
  it("goes as the person types, and is not carried into recovery or back", async () => {
    hoisted.login.passkeyBegin.mockRejectedValue(refused());
    mount();
    const dialog = await sheet(SIGN_IN);
    const identifier = field(dialog, "Email or @handle");
    await userEvent.fill(identifier, "ada");
    await userEvent.click(button(dialog, "Continue"));
    await within(dialog).findByRole("alert");
    expect(dialog.textContent).not.toContain("PLANTED");

    await userEvent.type(identifier, "x");
    expect(within(dialog).queryByRole("alert")).toBeNull();

    await userEvent.click(button(dialog, "Continue"));
    const line = await within(dialog).findByRole("alert");
    await userEvent.click(within(line).getByRole("button", { name: "Lost your passkey?" }));
    const recovering = await sheet(RECOVER);
    expect(within(recovering).queryByRole("alert")).toBeNull();

    await userEvent.click(button(recovering, "Back to sign in"));
    const back = await sheet(SIGN_IN);
    expect(within(back).queryByRole("alert")).toBeNull();
  });

  it("empties a refused recovery code, keeps the identifier, and goes as either field is typed in", async () => {
    hoisted.recovery.loginWithRecoveryCode.mockRejectedValue(refused());
    mount();
    const dialog = await openRecovery();
    await userEvent.click(button(dialog, "Use a recovery code"));
    const identifier = field(dialog, "Email or @handle");
    const code = field(dialog, "Recovery code");
    await userEvent.fill(identifier, "@ada");
    await userEvent.fill(code, "abcd-1234-5678-ef00");
    await userEvent.click(button(dialog, "Sign in with recovery code"));
    await within(dialog).findByRole("alert");

    expect(field(dialog, "Recovery code").value).toBe("");
    expect(field(dialog, "Email or @handle").value).toBe("@ada");
    expect(document.activeElement).toBe(field(dialog, "Recovery code"));

    await userEvent.keyboard("a");
    expect(within(dialog).queryByRole("alert")).toBeNull();

    await userEvent.fill(field(dialog, "Recovery code"), "abcd-1234-5678-ef00");
    await userEvent.click(button(dialog, "Sign in with recovery code"));
    await within(dialog).findByRole("alert");
    await userEvent.type(field(dialog, "Email or @handle"), "x");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("goes as the address for an emailed link is typed in", async () => {
    hoisted.recovery.emailRecoveryBegin.mockRejectedValue(refused());
    mount();
    const dialog = await openRecovery();
    await userEvent.click(button(dialog, "Email me a link"));
    const address = field(dialog, "Email address on the account");
    await userEvent.fill(address, "ada@example.com");
    await userEvent.click(button(dialog, "Send the link"));
    await within(dialog).findByRole("alert");
    await userEvent.type(address, "x");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("empties a refused authenticator code, puts focus in its first box, and goes on the next digit", async () => {
    hoisted.recovery.totpRecoveryComplete.mockRejectedValue(refused());
    mount();
    const dialog = await openRecovery();
    await userEvent.click(button(dialog, "Use your authenticator app"));
    await userEvent.fill(field(dialog, "Email or @handle"), "@ada");
    await typeCode(dialog, "654321");
    await userEvent.click(button(dialog, "Continue"));
    await within(dialog).findByRole("alert");

    expect(boxes(dialog).map((b) => b.value)).toEqual(["", "", "", "", "", ""]);
    await waitFor(() => expect(document.activeElement).toBe(boxes(dialog)[0]));

    await userEvent.keyboard("1");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });
});

describe("focus at each view change", () => {
  it("lands in the new view's first field, or its action where it has none, and never on the page", async () => {
    mount();
    const signIn = await sheet(SIGN_IN);
    await userEvent.click(button(signIn, "Lost your passkey?"));
    const dialog = await sheet(RECOVER);
    // The chooser has no field: its action, as the step-up sheet's "Use passkey".
    expect(document.activeElement).toBe(button(dialog, "Email me a link"));

    await userEvent.click(button(dialog, "Email me a link"));
    expect(document.activeElement).toBe(field(dialog, "Email address on the account"));
    await userEvent.click(button(dialog, "Back"));
    // Back returns focus to the way that was left.
    expect(document.activeElement).toBe(button(dialog, "Email me a link"));

    await userEvent.click(button(dialog, "Use your authenticator app"));
    expect(document.activeElement).toBe(field(dialog, "Email or @handle"));
    await userEvent.click(button(dialog, "Back"));
    expect(document.activeElement).toBe(button(dialog, "Use your authenticator app"));

    await userEvent.click(button(dialog, "Use a recovery code"));
    expect(document.activeElement).toBe(field(dialog, "Email or @handle"));
    await userEvent.click(button(dialog, "Back"));
    expect(document.activeElement).toBe(button(dialog, "Use a recovery code"));

    await userEvent.click(button(dialog, "Back to sign in"));
    const back = await sheet(SIGN_IN);
    expect(document.activeElement).toBe(field(back, "Email or @handle"));
    // No view on the way held a session, so none was ended.
    expect(hoisted.recovery.endRecoverySession).not.toHaveBeenCalled();
  });
});

describe("the emailed link's wait", () => {
  // Every way out of the dialog ends the wait in this tab, as Cancel does, so
  // the next sign-in here never shows someone's address and number again. A
  // reload, which runs no cleanup, still resumes it.
  it.each([
    ["Escape", async () => userEvent.keyboard("{Escape}")],
    [
      "a press outside",
      async () =>
        userEvent.click(scrimOf(screen.getByRole("dialog", { name: RECOVER })), {
          position: { x: 20, y: 20 },
        }),
    ],
  ])("ends when %s closes the dialog", async (_, close) => {
    hoisted.recovery.emailRecoveryBegin.mockResolvedValue({
      requestId: "recovery_000000000001",
      claimSecret: "c".repeat(64),
      pairingCode: "47",
      expiresAt: Math.floor(Date.now() / 1000) + 600,
    });
    mount();
    const dialog = await openRecovery();
    await userEvent.click(button(dialog, "Email me a link"));
    await userEvent.fill(field(dialog, "Email address on the account"), "ada@example.com");
    await userEvent.click(button(dialog, "Send the link"));
    await within(dialog).findByRole("heading", { name: "Check your email" });
    expect(sessionStorage.getItem("osn.recovery.pending")).not.toBeNull();

    await close();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sessionStorage.getItem("osn.recovery.pending")).toBeNull();
  });
});

describe("a held recovery session", () => {
  it("asks before Cancel, Escape or a press outside leaves it, and Leave ends it", async () => {
    // A session 31 s from its end is renewed a second in, so Leave holds the
    // renewed token.
    refreshHeldSession.mockResolvedValueOnce({
      held: true,
      session: {
        accessToken: "acc_renewed",
        idToken: null,
        expiresAt: Date.now() + 600_000,
        scopes: [],
      },
    });
    const { setOpen } = mount();
    const dialog = await reachEnrolment("@ada", 31_000);
    const enrolHeading = () =>
      within(dialog).getByRole("heading", { name: "Add a passkey to get back in" });
    expect(document.activeElement).toBe(enrolHeading());

    // Focus moving outside the sheet asks nothing.
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    await new Promise((r) => setTimeout(r, 50));
    expect(enrolHeading()).toBeTruthy();
    expect(within(dialog).queryByRole("heading", { name: "Leave without a passkey?" })).toBeNull();
    outside.remove();

    await userEvent.click(button(dialog, "Cancel"));
    const question = within(dialog).getByRole("heading", { name: "Leave without a passkey?" });
    expect(screen.getByRole("dialog", { name: RECOVER })).toBe(dialog);
    expect(footerRow(dialog)).toEqual(["Cancel", "Leave"]);
    expect(document.activeElement).toBe(button(dialog, "Cancel"));
    expect(button(dialog, "Cancel").getAttribute("aria-describedby")?.split(" ")).toContain(
      question.id,
    );

    // Escape is the question's Cancel: back to the passkey.
    await userEvent.keyboard("{Escape}");
    expect(enrolHeading()).toBeTruthy();
    expect(document.activeElement).toBe(enrolHeading());
    // Escape on the passkey step asks, as Cancel does.
    await userEvent.keyboard("{Escape}");
    within(dialog).getByRole("heading", { name: "Leave without a passkey?" });
    await userEvent.click(button(dialog, "Cancel"));
    expect(enrolHeading()).toBeTruthy();

    // So does a press outside the sheet.
    await userEvent.click(scrimOf(dialog), { position: { x: 20, y: 20 } });
    within(dialog).getByRole("heading", { name: "Leave without a passkey?" });
    expect(screen.getByRole("dialog", { name: RECOVER })).toBe(dialog);
    expect(logout).not.toHaveBeenCalled();
    // Asking ends nothing.
    expect(hoisted.recovery.endRecoverySession).not.toHaveBeenCalled();
    await waitFor(() => expect(refreshHeldSession).toHaveBeenCalledOnce(), { timeout: 3_000 });

    await userEvent.click(button(dialog, "Leave"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Never `/logout`: it ends whatever session the browser's cookie names,
    // which may be another tab's sign-in by now. The session is ended by its
    // own token instead, once.
    expect(logout).not.toHaveBeenCalled();
    expect(hoisted.recovery.endRecoverySession).toHaveBeenCalledExactlyOnceWith({
      accessToken: "acc_renewed",
    });

    setOpen(true);
    const reopened = await sheet(SIGN_IN);
    expect(field(reopened, "Email or @handle")).toBeTruthy();
  });

  it("says the passkey is added, and opens sign-in with the identifier filled in and Continue focused", async () => {
    mount();
    const dialog = await reachEnrolment("@ada");
    await userEvent.click(button(dialog, "Add a passkey"));
    const added = await within(dialog).findByRole("heading", { name: "Passkey added" });
    expect(document.activeElement).toBe(added);
    expect(dialog.textContent).not.toMatch(/back in/i);
    expect(adoptSession).not.toHaveBeenCalled();

    await userEvent.click(button(dialog, "Sign in with your new passkey"));
    const signIn = await sheet(SIGN_IN);
    const identifier = field(signIn, "Email or @handle");
    expect(identifier.value).toBe("@ada");
    // The owner's "Continue when filled": nothing is left to type, so no
    // keyboard rises.
    expect(document.activeElement).toBe(button(signIn, "Continue"));
    // The passkey lifted the session; nothing is ended.
    expect(hoisted.recovery.endRecoverySession).not.toHaveBeenCalled();
  });

  it("ends the session by its token on Start again after a passkey that failed", async () => {
    hoisted.startRegistration.mockRejectedValue(
      Object.assign(new Error("PLANTED"), { name: "NotAllowedError" }),
    );
    mount();
    const dialog = await reachEnrolment();
    await userEvent.click(button(dialog, "Add a passkey"));
    await userEvent.click(await within(dialog).findByRole("button", { name: "Start again" }));

    await within(dialog).findByRole("button", { name: "Email me a link" });
    await waitFor(() =>
      expect(hoisted.recovery.endRecoverySession).toHaveBeenCalledExactlyOnceWith({
        accessToken: "acc_recovery",
      }),
    );
    expect(logout).not.toHaveBeenCalled();
  });

  it("ends the session by its token when the dialog closes under it", async () => {
    const { setOpen } = mount();
    await reachEnrolment();

    // The host closes the dialog (a session arriving from another tab does
    // the same), and the form goes with it.
    setOpen(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await waitFor(() =>
      expect(hoisted.recovery.endRecoverySession).toHaveBeenCalledExactlyOnceWith({
        accessToken: "acc_recovery",
      }),
    );
    expect(logout).not.toHaveBeenCalled();
  });
});

describe("coming back to sign-in with the identifier filled in", () => {
  // The owner's "Continue when filled" (#2050): Continue takes focus, so no
  // keyboard rises for a field with nothing left to type. Continue is
  // disabled while the verification challenge holds no token, and a disabled
  // button takes no focus: the challenge, what it waits on, holds focus
  // meanwhile and hands it to Continue as a token arrives, unless the person
  // has moved focus. A stand-in challenge here hands over, expires and fails
  // when told to, as Cloudflare's does on its own.

  /** The stand-in's latest widget: its callbacks, as the view gave them. */
  let widget: {
    callback?: (token: string) => void;
    "expired-callback"?: () => void;
    "error-callback"?: () => void;
  } = {};

  async function mountWithChallenge() {
    widget = {};
    (window as { turnstile?: unknown }).turnstile = {
      render: (_el: HTMLElement, opts: typeof widget) => {
        widget = opts;
        return "widget";
      },
      reset: () => {},
      remove: () => {},
    };
    render(() => (
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
      <AuthContext.Provider value={signedOut() as any}>
        <Dialog open onOpenChange={() => {}}>
          <ResponsiveDialogContent>
            <SignIn
              host="dialog"
              client={hoisted.login as never}
              recoveryClient={hoisted.recovery as never}
              turnstileSiteKey="0x4AAAAAADnA2piUnbgG_kVw"
              productName="Musubi"
              onCancel={() => {}}
            />
          </ResponsiveDialogContent>
        </Dialog>
      </AuthContext.Provider>
    ));
    return sheet(SIGN_IN);
  }

  /** Recovery and back, with `typed` in the field (none for an empty one). */
  async function backFromRecovery(dialog: HTMLElement, typed?: string) {
    // The first view's widget hands over a token, as it would before the
    // person goes to recovery.
    widget.callback?.("tok-first");
    if (typed) await userEvent.fill(field(dialog, "Email or @handle"), typed);
    await userEvent.click(button(dialog, "Lost your passkey?"));
    const recovering = await sheet(RECOVER);
    await userEvent.click(button(recovering, "Back to sign in"));
    const back = await sheet(SIGN_IN);
    return {
      back,
      proceed: button(back, "Continue") as HTMLButtonElement,
      challenge: () => within(back).getByRole("group", { name: "Human verification challenge" }),
    };
  }

  it("holds focus on the challenge until its token lets Continue take it", async () => {
    const { proceed, challenge } = await backFromRecovery(await mountWithChallenge(), "@ada");
    // The token the first view's challenge gave went with it: the new one has
    // not handed one over yet.
    expect(proceed.disabled).toBe(true);
    expect(document.activeElement).toBe(challenge());
    // The dialog's focus trap leaves it there.
    await new Promise((r) => setTimeout(r, 100));
    expect(document.activeElement).toBe(challenge());

    widget.callback?.("tok-1");
    await waitFor(() => expect(document.activeElement).toBe(proceed));
  });

  it("leaves focus where the person moved it when the token arrives", async () => {
    const { back, proceed } = await backFromRecovery(await mountWithChallenge(), "@ada");
    const identifier = field(back, "Email or @handle");
    await userEvent.click(identifier);
    widget.callback?.("tok-1");
    await waitFor(() => expect(proceed.disabled).toBe(false));
    expect(document.activeElement).toBe(identifier);
  });

  it("keeps focus in an empty field, token or not", async () => {
    const { back, proceed } = await backFromRecovery(await mountWithChallenge());
    const identifier = field(back, "Email or @handle");
    expect(document.activeElement).toBe(identifier);
    widget.callback?.("tok-1");
    await new Promise((r) => setTimeout(r, 50));
    expect(proceed.disabled).toBe(true);
    expect(document.activeElement).toBe(identifier);
  });

  it("moves focus to the challenge when the token expires under Continue, and back with the next one", async () => {
    const { proceed, challenge } = await backFromRecovery(await mountWithChallenge(), "@ada");
    widget.callback?.("tok-1");
    await waitFor(() => expect(document.activeElement).toBe(proceed));

    widget["expired-callback"]?.();
    await waitFor(() => expect(proceed.disabled).toBe(true));
    expect(document.activeElement).toBe(challenge());

    widget.callback?.("tok-2");
    await waitFor(() => expect(document.activeElement).toBe(proceed));
  });

  it("leaves focus on the challenge after Try again, as on a first view", async () => {
    const { back, challenge } = await backFromRecovery(await mountWithChallenge(), "@ada");
    widget["error-callback"]?.();
    await within(back).findByRole("alert");
    // The person goes to Try again, which puts focus back on the challenge.
    await userEvent.click(within(back).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(document.activeElement).toBe(challenge()));

    widget.callback?.("tok-1");
    await new Promise((r) => setTimeout(r, 100));
    expect(document.activeElement).toBe(challenge());
  });
});

describe("the recovery chooser", () => {
  it("makes the recovery code a code field", async () => {
    mount();
    const dialog = await openRecovery();
    await userEvent.click(button(dialog, "Use a recovery code"));
    const code = field(dialog, "Recovery code");
    expect(code.getAttribute("autocapitalize")).toBe("none");
    expect(code.getAttribute("spellcheck")).toBe("false");
    // The code face: set apart from the identifier's text, character by
    // character.
    const identifier = field(dialog, "Email or @handle");
    expect(getComputedStyle(code).fontFamily).not.toBe(getComputedStyle(identifier).fontFamily);
  });
});

describe("a browser that cannot use passkeys", () => {
  it("is told plainly on sign-in and on the recovery chooser", async () => {
    hoisted.webauthnSupported = false;
    mount();
    const dialog = await sheet(SIGN_IN);
    within(dialog).getByText(
      /You sign in to Musubi with a passkey, and this browser can't use one/,
    );
    expect(dialog.textContent).not.toMatch(/WebAuthn|FIDO2|QR|ceremony|cross-device/i);

    await userEvent.click(button(dialog, "Use a recovery code instead"));
    const recovering = await sheet(RECOVER);
    within(recovering).getByText(/this browser can't add one/);
    expect(recovering.textContent).not.toMatch(/WebAuthn|FIDO2|QR|ceremony|cross-device/i);
    expect(footerRow(recovering)).toEqual(["Cancel", "Use a recovery code"]);
    // Focus at each view change here too: the action, where neither view has a field.
    expect(document.activeElement).toBe(button(recovering, "Use a recovery code"));
    await userEvent.click(button(recovering, "Back to sign in"));
    const back = await sheet(SIGN_IN);
    expect(document.activeElement).toBe(button(back, "Use a recovery code instead"));
  });
});

describe("each screen", () => {
  const WIDTHS = [320, 768] as const;
  const THEMES = ["light", "dark"] as const;

  /** Nothing in the sheet scrolls sideways, and the footer pair is one row. */
  function expectFits(dialog: HTMLElement) {
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    const cancel = within(dialog).queryByRole("button", { name: "Cancel" });
    if (!cancel) return;
    const tops = [...cancel.parentElement!.querySelectorAll("button")].map(
      (b) => b.getBoundingClientRect().top,
    );
    expect(new Set(tops).size).toBe(1);
  }

  for (const theme of THEMES) {
    it.each(WIDTHS)(`at %ipx (${theme})`, async (width) => {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await page.viewport(width, width < 768 ? 844 : 1024);
      const shot = async (name: string, dialog: HTMLElement) => {
        await settle();
        expectFits(dialog);
        await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });
      };

      hoisted.login.passkeyBegin.mockRejectedValue(refused());
      hoisted.recovery.loginWithRecoveryCode.mockRejectedValue(refused());
      hoisted.recovery.emailRecoveryBegin.mockResolvedValue({
        requestId: "recovery_000000000001",
        claimSecret: "c".repeat(64),
        pairingCode: "47",
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      });
      const { setOpen } = mount();

      let dialog = await sheet(SIGN_IN);
      await shot("sign-in", dialog);
      await userEvent.fill(field(dialog, "Email or @handle"), "ada@example.com");
      await userEvent.click(button(dialog, "Continue"));
      await within(dialog).findByRole("alert");
      await shot("sign-in-refused", dialog);

      // The line's own "Lost your passkey?" and the step's link: either opens recovery.
      await userEvent.click(
        within(dialog).getAllByRole("button", { name: "Lost your passkey?" })[0]!,
      );
      dialog = await sheet(RECOVER);
      await shot("chooser", dialog);

      await userEvent.click(button(dialog, "Use a recovery code"));
      await userEvent.fill(field(dialog, "Email or @handle"), "@ada");
      await userEvent.fill(field(dialog, "Recovery code"), "abcd-1234-5678-ef00");
      await userEvent.click(button(dialog, "Sign in with recovery code"));
      await within(dialog).findByRole("alert");
      await shot("recovery-code-refused", dialog);
      await userEvent.click(button(dialog, "Back"));

      await userEvent.click(button(dialog, "Email me a link"));
      await userEvent.fill(field(dialog, "Email address on the account"), "ada@example.com");
      await shot("email-address", dialog);
      await userEvent.click(button(dialog, "Send the link"));
      await within(dialog).findByRole("heading", { name: "Check your email" });
      expect(within(dialog).getByText("We can send up to 3 links for this request.")).toBeTruthy();
      await shot("email-wait", dialog);
      await userEvent.click(button(dialog, "Back"));

      await userEvent.click(button(dialog, "Use your authenticator app"));
      await shot("authenticator", dialog);
      await userEvent.click(button(dialog, "Back"));
      await userEvent.click(button(dialog, "Back to sign in"));

      dialog = await reachEnrolment("@ada");
      await shot("enrol", dialog);
      await userEvent.click(button(dialog, "Cancel"));
      within(dialog).getByRole("heading", { name: "Leave without a passkey?" });
      await shot("leave", dialog);
      await userEvent.click(button(dialog, "Leave"));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      setOpen(true);

      // A session that ends a moment after it starts, for the timed-out step.
      dialog = await reachEnrolment("@ada", 1_500);
      await within(dialog).findByRole(
        "heading",
        { name: "That recovery session timed out" },
        { timeout: 4_000 },
      );
      await shot("expired", dialog);
      await userEvent.click(button(dialog, "Start again"));
      await userEvent.click(button(dialog, "Back to sign in"));

      dialog = await reachEnrolment("@ada");
      await userEvent.click(button(dialog, "Add a passkey"));
      await within(dialog).findByRole("heading", { name: "Passkey added" });
      await shot("passkey-added", dialog);

      cleanup();
      sessionStorage.clear();
      hoisted.webauthnSupported = false;
      setOpen(true);
      mount();
      dialog = await sheet(SIGN_IN);
      await shot("no-passkeys-sign-in", dialog);
      await userEvent.click(button(dialog, "Use a recovery code instead"));
      dialog = await sheet(RECOVER);
      await shot("no-passkeys-chooser", dialog);
    });
  }
});
