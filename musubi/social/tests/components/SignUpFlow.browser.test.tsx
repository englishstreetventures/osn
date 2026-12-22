import { AuthContext } from "@osn/client/solid";
import { Temporal } from "@shared/temporal";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/App.css";

const hoisted = vi.hoisted(() => ({
  registration: {
    checkHandle: vi.fn(),
    beginRegistration: vi.fn(),
    registrationStatus: vi.fn(),
    resendRegistrationLink: vi.fn(),
    passkeyRegisterBegin: vi.fn(),
    passkeyRegisterComplete: vi.fn(),
  },
  toastSuccess: vi.fn(),
  startRegistration: vi.fn(),
}));

vi.mock("../../src/lib/authClients", () => {
  const wait = () => new Promise<never>(() => {});
  return {
    loginClient: { passkeyBegin: wait, passkeyComplete: wait },
    recoveryClient: {},
    registrationClient: hoisted.registration,
  };
});

vi.mock("@shared/toast", () => ({
  toast: { success: hoisted.toastSuccess, error: vi.fn() },
}));

vi.mock("@simplewebauthn/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@simplewebauthn/browser")>()),
  startRegistration: hoisted.startRegistration,
}));

import { AuthDialogs } from "../../src/components/AuthDialogs";

const SHOTS = "../../../../e2e-artifacts/musubi-signup";

const PAIRING_CODE = "47";

function jwt(aud: string, jti?: string): string {
  const part = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${part({ alg: "ES256" })}.${part({ sub: "usr_000000000001", aud, jti })}.sig`;
}

const RESTRICTED = jwt("osn-recovery");
const RESTRICTED2 = jwt("osn-recovery", "renewed");
const ORDINARY = jwt("osn-access");
const EXPIRES_AT = epochMilliseconds() + 3_600_000;

const SESSIONS = new Map<
  string,
  { accessToken: string; idToken: null; expiresAt: number; scopes: [] }
>();
function sessionWith(accessToken: string) {
  if (!SESSIONS.has(accessToken)) {
    SESSIONS.set(accessToken, { accessToken, idToken: null, expiresAt: EXPIRES_AT, scopes: [] });
  }
  return SESSIONS.get(accessToken)!;
}

function begun(n: number) {
  return {
    requestId: `signup_00000000000${n}`,
    claimSecret: String(n).repeat(64),
    retireSecret: `${"f".repeat(63)}${n}`,
    pairingCode: PAIRING_CODE,
    expiresAt: Math.floor(epochMilliseconds() / 1000) + 600,
  };
}

function completed(handle: string) {
  return {
    status: "complete" as const,
    profileId: "usr_000000000001",
    handle,
    email: "ada@example.com",
    session: sessionWith(RESTRICTED),
  };
}

const adoptSession = vi.fn(async () => {});
const refreshHeldSession = vi.fn();

function signedOut(session: () => unknown = () => null) {
  const resource = <T,>(read: () => T) =>
    Object.assign(read, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: null,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    sessionError: () => undefined,
    session: resource(session),
    profiles: resource(() => null),
    activeProfileId: () => null,
    adoptSession,
    refreshHeldSession,
  };
}

function mount(initial: "register" | "signIn" | null, session?: () => unknown) {
  const [open, setOpen] = createSignal(initial);
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext value={signedOut(session) as any}>
      <AuthDialogs
        showRegister={open() === "register"}
        onShowRegisterChange={(o) =>
          setOpen((now) => (o ? "register" : now === "register" ? null : now))
        }
        showSignIn={open() === "signIn"}
        onShowSignInChange={(o) => setOpen((now) => (o ? "signIn" : now === "signIn" ? null : now))}
      />
    </AuthContext>
  ));
  return { open, setOpen };
}

const REGISTER = "Create your Musubi account";
const SIGN_IN = "Sign in to Musubi";

const sheet = (name: string) =>
  waitFor(() => {
    const dialog = screen.getByRole("dialog", { name });
    expect(dialog.querySelector("[aria-busy]"), "the form's code is in").toBeNull();
    return dialog;
  });

function advance(ms: number) {
  vi.advanceTimersByTime(ms);
  flush();
}

async function settle() {
  await vi.waitFor(() => expect(document.querySelector("[data-starting-style]")).toBeNull());
  const ending = document.getAnimations().filter((a) => {
    const end = a.effect?.getComputedTiming().endTime;
    return typeof end === "number" && Number.isFinite(end) && end <= 5_000;
  });
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

async function fillDetails(
  dialog: HTMLElement,
  fields: { email?: string; handle?: string; birthdate?: string; name?: string },
) {
  if (fields.email !== undefined)
    await userEvent.fill(within(dialog).getByLabelText("Email"), fields.email);
  if (fields.handle !== undefined)
    await userEvent.fill(within(dialog).getByLabelText("Handle"), fields.handle);
  if (fields.birthdate !== undefined)
    await userEvent.fill(within(dialog).getByLabelText("Date of birth"), fields.birthdate);
  if (fields.name !== undefined)
    await userEvent.fill(within(dialog).getByLabelText("Display name (optional)"), fields.name);
}

const send = (dialog: HTMLElement) =>
  within(dialog).getByRole("button", {
    name: /^(Send verification link|Sending…|Try again in)/,
  }) as HTMLButtonElement;

const countdown = (button: HTMLElement) =>
  button.querySelector("span > span:not([aria-hidden])")?.textContent ?? button.textContent;

const valueOf = (field: HTMLElement) => (field as HTMLInputElement).value;

function stored(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i)!;
    out[key] = JSON.parse(sessionStorage.getItem(key)!);
  }
  return out;
}

function walk(value: unknown, keys: string[] = [], strings: string[] = []) {
  if (typeof value === "string") strings.push(value);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      keys.push(k);
      walk(v, keys, strings);
    }
  }
  return { keys, strings };
}

function reload() {
  cleanup();
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.clearAllMocks();
  hoisted.registration.checkHandle.mockResolvedValue({ available: true });
  hoisted.registration.registrationStatus.mockResolvedValue({
    status: "pending",
    pairingCode: PAIRING_CODE,
  });
  hoisted.registration.passkeyRegisterBegin.mockResolvedValue({ challenge: "c" });
  hoisted.registration.passkeyRegisterComplete.mockResolvedValue({ passkeyId: "pk_1" });
  hoisted.startRegistration.mockResolvedValue({ id: "cred" });
  refreshHeldSession.mockResolvedValue({ held: true, session: sessionWith(ORDINARY) });
});

afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  await commands.emulateMedia({ reducedMotion: "no-preference" });
  await page.viewport(414, 896);
});

describe("the details, once a link is sent", () => {
  it("lock while it is pending, and the welcome names the handle the server answered", async () => {
    hoisted.registration.beginRegistration
      .mockResolvedValueOnce(begun(1))
      .mockResolvedValueOnce(begun(2));
    mount("register");
    let dialog = await sheet(REGISTER);
    await fillDetails(dialog, {
      email: "ada@example.com",
      handle: "ada",
      birthdate: "1990-01-01",
      name: "Ada",
    });
    await waitFor(() => expect(send(dialog).disabled).toBe(false));
    await userEvent.click(send(dialog));

    await within(dialog).findByRole("heading", { name: "Check your email" });
    expect(within(dialog).queryByLabelText("Handle")).toBeNull();
    expect(within(dialog).queryByLabelText("Email")).toBeNull();

    await userEvent.click(within(dialog).getByRole("button", { name: "Start again" }));
    dialog = await sheet(REGISTER);
    expect(valueOf(within(dialog).getByLabelText("Handle"))).toBe("ada");
    await userEvent.fill(within(dialog).getByLabelText("Handle"), "ada_two");
    await waitFor(() => expect(send(dialog).disabled).toBe(false));
    await userEvent.click(send(dialog));
    await within(dialog).findByRole("heading", { name: "Check your email" });

    const second = hoisted.registration.beginRegistration.mock.calls[1]![0] as {
      handle: string;
      previous?: { requestId: string };
    };
    expect(second.handle).toBe("ada_two");
    expect(second.previous?.requestId).toBe(begun(1).requestId);

    hoisted.registration.registrationStatus.mockResolvedValue(completed("ada_server"));
    window.dispatchEvent(new Event("focus"));
    await within(dialog).findByRole("button", { name: "Add a passkey" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add a passkey" }));

    await waitFor(() => expect(adoptSession).toHaveBeenCalledWith(sessionWith(ORDINARY)));
    expect(hoisted.toastSuccess.mock.calls).toEqual([["Welcome, @ada_server"]]);
  });
});

describe("what was typed", () => {
  it("survives closing the dialog and a reload, with no number and no under-13 date stored", async () => {
    const { setOpen } = mount("register");
    let dialog = await sheet(REGISTER);
    await fillDetails(dialog, { email: "ada@example.com", handle: "ada", birthdate: "2020-01-01" });
    expect(walk(stored()).strings).not.toContain("2020-01-01");
    await fillDetails(dialog, { birthdate: "1990-01-01", name: "Ada Lovelace" });

    setOpen(null);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: REGISTER })).toBeNull());
    setOpen("register");
    dialog = await sheet(REGISTER);
    expect(valueOf(within(dialog).getByLabelText("Email"))).toBe("ada@example.com");
    expect(valueOf(within(dialog).getByLabelText("Handle"))).toBe("ada");
    expect(valueOf(within(dialog).getByLabelText("Date of birth"))).toBe("1990-01-01");
    expect(valueOf(within(dialog).getByLabelText("Display name (optional)"))).toBe("Ada Lovelace");

    reload();
    mount("register");
    dialog = await sheet(REGISTER);
    expect(valueOf(within(dialog).getByLabelText("Email"))).toBe("ada@example.com");
    expect(valueOf(within(dialog).getByLabelText("Handle"))).toBe("ada");
    expect(valueOf(within(dialog).getByLabelText("Date of birth"))).toBe("1990-01-01");
    expect(valueOf(within(dialog).getByLabelText("Display name (optional)"))).toBe("Ada Lovelace");
    await waitFor(() => expect(send(dialog).disabled).toBe(false));

    hoisted.registration.beginRegistration.mockResolvedValueOnce(begun(1));
    await userEvent.click(send(dialog));
    await within(dialog).findByRole("heading", { name: "Check your email" });
    reload();
    mount(null);
    dialog = await sheet(REGISTER);
    await within(dialog).findByRole("heading", { name: "Check your email" });

    const { keys, strings } = walk(stored());
    expect(strings).not.toContain(PAIRING_CODE);
    expect(keys.filter((k) => /pairing|number|code|linkSecret/i.test(k))).toEqual([]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Start again" }));
    dialog = await sheet(REGISTER);
    expect(valueOf(within(dialog).getByLabelText("Date of birth"))).toBe("1990-01-01");
    expect(valueOf(within(dialog).getByLabelText("Display name (optional)"))).toBe("Ada Lovelace");
  });
});

describe("the date of birth", () => {
  it("refuses a date in the future, or more than 120 years ago, with a line saying so", async () => {
    mount("register");
    const dialog = await sheet(REGISTER);
    const field = within(dialog).getByLabelText("Date of birth");
    await fillDetails(dialog, { email: "ada@example.com", handle: "ada" });

    const nextYear = Temporal.Now.plainDateISO().year + 1;
    await userEvent.fill(field, `${nextYear}-01-01`);
    await within(dialog).findByText("That date is in the future. Enter your date of birth.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(send(dialog).disabled).toBe(true);

    await userEvent.fill(field, "1890-01-01");
    await within(dialog).findByText("Check the year. That date is more than 120 years ago.");
    expect(send(dialog).disabled).toBe(true);

    expect(field.getAttribute("max")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(field.getAttribute("min")).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await userEvent.fill(field, "1990-01-01");
    await waitFor(() => expect(send(dialog).disabled).toBe(false));
    expect(field.getAttribute("aria-invalid")).toBeNull();
  });
});

describe("Send after a rate limit", () => {
  it("stays disabled for 60 seconds, counting down", async () => {
    hoisted.registration.beginRegistration.mockRejectedValue(
      Object.assign(new Error("rate limited"), { status: 429, code: "rate_limited" }),
    );
    mount("register");
    const dialog = await sheet(REGISTER);
    await fillDetails(dialog, {
      email: "ada@example.com",
      handle: "ada",
      birthdate: "1990-01-01",
    });
    await waitFor(() => expect(send(dialog).disabled).toBe(false));

    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date", "Temporal"] });
    await userEvent.click(send(dialog));
    await vi.waitUntil(() => /Try again in/.test(countdown(send(dialog)) ?? ""));

    expect(send(dialog).disabled).toBe(true);
    expect(countdown(send(dialog))).toBe("Try again in 60s");
    expect(within(dialog).getByRole("alert").textContent).toContain("Too many attempts");
    expect(document.activeElement?.contains(within(dialog).getByRole("alert"))).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
    await page.screenshot({ path: `${SHOTS}/details-rate-limited-414.png` });

    advance(30_000);
    expect(countdown(send(dialog))).toBe("Try again in 30s");
    expect(send(dialog).disabled).toBe(true);

    advance(29_000);
    expect(countdown(send(dialog))).toBe("Try again in 1s");
    advance(1_000);
    expect(send(dialog).textContent).toBe("Send verification link");
    expect(send(dialog).disabled).toBe(false);
  });
});

describe("Send's countdown", () => {
  it("holds Send's width and Cancel's place as the label loses a digit", async () => {
    hoisted.registration.beginRegistration.mockRejectedValue(
      Object.assign(new Error("rate limited"), { status: 429, code: "rate_limited" }),
    );
    await page.viewport(320, 844);
    mount("register");
    const dialog = await sheet(REGISTER);
    await fillDetails(dialog, {
      email: "ada@example.com",
      handle: "ada",
      birthdate: "1990-01-01",
    });
    await waitFor(() => expect(send(dialog).disabled).toBe(false));
    await settle();

    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date", "Temporal"] });
    await userEvent.click(send(dialog));
    await vi.waitUntil(() => /Try again in/.test(countdown(send(dialog)) ?? ""));
    const cancel = () => within(dialog).getByRole("button", { name: "Cancel" });
    const read = () => ({
      label: countdown(send(dialog)),
      sendWidth: send(dialog).getBoundingClientRect().width,
      sendLeft: send(dialog).getBoundingClientRect().left,
      cancelX: cancel().getBoundingClientRect().left,
    });

    advance(50_000);
    const ten = read();
    advance(1_000);
    const nine = read();
    expect(ten.label).toBe("Try again in 10s");
    expect(nine.label).toBe("Try again in 9s");
    expect(nine.sendWidth).toBe(ten.sendWidth);
    expect(nine.cancelX).toBe(ten.cancelX);
    advance(8_000);
    const one = read();
    expect(one.label).toBe("Try again in 1s");
    expect(one.sendWidth).toBe(ten.sendWidth);
    expect(one.cancelX).toBe(ten.cancelX);
  });
});

describe("the passkey step", () => {
  async function toPasskeyStep() {
    hoisted.registration.beginRegistration.mockResolvedValueOnce(begun(1));
    mount("register");
    const dialog = await sheet(REGISTER);
    await fillDetails(dialog, {
      email: "ada@example.com",
      handle: "ada",
      birthdate: "1990-01-01",
    });
    await waitFor(() => expect(send(dialog).disabled).toBe(false));
    await userEvent.click(send(dialog));
    await within(dialog).findByRole("heading", { name: "Check your email" });
    hoisted.registration.registrationStatus.mockResolvedValue(completed("ada"));
    window.dispatchEvent(new Event("focus"));
    await within(dialog).findByRole("button", { name: "Add a passkey" });
  }

  it("reopens on a reload and finishes there, with a token from the cookie", async () => {
    await toPasskeyStep();
    reload();
    refreshHeldSession
      .mockResolvedValueOnce({ held: true, session: sessionWith(RESTRICTED) })
      .mockResolvedValueOnce({ held: true, session: sessionWith(ORDINARY) });
    mount(null);
    const dialog = await sheet(REGISTER);
    await userEvent.click(await within(dialog).findByRole("button", { name: "Add a passkey" }));

    await waitFor(() => expect(adoptSession).toHaveBeenCalledWith(sessionWith(ORDINARY)));
    expect(hoisted.registration.passkeyRegisterBegin).toHaveBeenCalledWith({
      profileId: "usr_000000000001",
      accessToken: RESTRICTED,
    });
    expect(hoisted.toastSuccess).toHaveBeenCalledWith("Welcome, @ada");
    expect(stored()).toEqual({});
  });

  const RAN_OUT = "This sign-up ran out of time";
  const RAN_OUT_LINE =
    "Your account is saved, but it has no passkey yet. Sign in, choose “Lost your passkey?”, and confirm your email to add one.";

  it("says how to finish once the session behind it has ended, and offers only sign-in", async () => {
    await toPasskeyStep();
    reload();
    refreshHeldSession.mockRejectedValue(Object.assign(new Error("refused"), { refused: true }));
    mount(null);
    let dialog = await sheet(REGISTER);
    await userEvent.click(await within(dialog).findByRole("button", { name: "Add a passkey" }));

    const ended = await within(dialog).findByRole("heading", { name: RAN_OUT });
    expect(within(dialog).getByText(RAN_OUT_LINE)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(ended));
    expect(within(dialog).queryByLabelText("Email")).toBeNull();
    expect(hoisted.registration.passkeyRegisterBegin).not.toHaveBeenCalled();
    expect(adoptSession).not.toHaveBeenCalled();
    expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
    await page.screenshot({ path: `${SHOTS}/ran-out-414.png` });

    await userEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));
    dialog = await sheet(SIGN_IN);
    expect(dialog).toBeTruthy();
  });

  it("ends the same way when the cookie answers for another account", async () => {
    await toPasskeyStep();
    reload();
    const part = (value: unknown) =>
      btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    const otherAccount = `${part({ alg: "ES256" })}.${part({ sub: "usr_0000000000ff", aud: "osn-access" })}.sig`;
    refreshHeldSession.mockResolvedValue({ held: true, session: sessionWith(otherAccount) });
    mount(null);
    const dialog = await sheet(REGISTER);
    await userEvent.click(await within(dialog).findByRole("button", { name: "Add a passkey" }));

    await within(dialog).findByRole("heading", { name: RAN_OUT });
    expect(adoptSession).not.toHaveBeenCalled();
    expect(hoisted.registration.passkeyRegisterBegin).not.toHaveBeenCalled();
    expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
  });

  it("says to sign in with the new passkey when the session is gone once it is in", async () => {
    await toPasskeyStep();
    const dialog = screen.getByRole("dialog", { name: REGISTER });
    refreshHeldSession.mockRejectedValue(Object.assign(new Error("refused"), { refused: true }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add a passkey" }));

    await within(dialog).findByRole("heading", { name: "Passkey added" });
    expect(
      within(dialog).getByText(
        "You're not signed in yet. Sign in with your new passkey to finish.",
      ),
    ).toBeTruthy();
    expect(hoisted.registration.passkeyRegisterComplete).toHaveBeenCalledTimes(1);
    expect(adoptSession).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole("button", { name: "Try again" })).toBeNull();
    await page.screenshot({ path: `${SHOTS}/added-414.png` });
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Sign in with your new passkey" }),
    );
    await sheet(SIGN_IN);
  });

  it("publishes the session an ordinary renewal brings, when the passkey went in from another tab", async () => {
    await toPasskeyStep();
    reload();
    refreshHeldSession.mockResolvedValue({ held: true, session: sessionWith(ORDINARY) });
    mount(null);
    const dialog = await sheet(REGISTER);
    await userEvent.click(await within(dialog).findByRole("button", { name: "Add a passkey" }));

    await waitFor(() => expect(adoptSession).toHaveBeenCalledWith(sessionWith(ORDINARY)));
    expect(hoisted.registration.passkeyRegisterBegin).not.toHaveBeenCalled();
    expect(hoisted.startRegistration).not.toHaveBeenCalled();
    expect(hoisted.toastSuccess).toHaveBeenCalledWith("Welcome, @ada");
    expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
  });

  it("says to sign in when that session cannot be published", async () => {
    await toPasskeyStep();
    reload();
    refreshHeldSession.mockResolvedValue({ held: true, session: sessionWith(ORDINARY) });
    adoptSession.mockRejectedValueOnce(new Error("quota"));
    mount(null);
    const dialog = await sheet(REGISTER);
    await userEvent.click(await within(dialog).findByRole("button", { name: "Add a passkey" }));

    await within(dialog).findByRole("heading", { name: "Passkey added" });
    expect(
      within(dialog).getByText(
        "You're not signed in yet. Sign in with your new passkey to finish.",
      ),
    ).toBeTruthy();
    expect(hoisted.registration.passkeyRegisterBegin).not.toHaveBeenCalled();
    expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
  });

  it("publishes nothing when the renewal after enrolment is still restricted", async () => {
    await toPasskeyStep();
    const dialog = screen.getByRole("dialog", { name: REGISTER });
    refreshHeldSession.mockResolvedValue({ held: true, session: sessionWith(RESTRICTED) });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add a passkey" }));

    await within(dialog).findByRole("heading", { name: "Passkey added" });
    expect(
      within(dialog).getByText(
        "You're not signed in yet. Sign in with your new passkey to finish.",
      ),
    ).toBeTruthy();
    expect(hoisted.registration.passkeyRegisterComplete).toHaveBeenCalledTimes(1);
    expect(adoptSession).not.toHaveBeenCalled();
  });

  it("renews the held token once when enrolment answers 401", async () => {
    await toPasskeyStep();
    const dialog = screen.getByRole("dialog", { name: REGISTER });
    hoisted.registration.passkeyRegisterBegin.mockRejectedValueOnce(
      Object.assign(new Error("unauthorized"), { status: 401 }),
    );
    refreshHeldSession
      .mockResolvedValueOnce({ held: true, session: sessionWith(RESTRICTED2) })
      .mockResolvedValue({ held: true, session: sessionWith(ORDINARY) });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add a passkey" }));

    await waitFor(() => expect(adoptSession).toHaveBeenCalledWith(sessionWith(ORDINARY)));
    expect(hoisted.registration.passkeyRegisterBegin).toHaveBeenCalledTimes(2);
    expect(hoisted.registration.passkeyRegisterBegin).toHaveBeenNthCalledWith(1, {
      profileId: "usr_000000000001",
      accessToken: RESTRICTED,
    });
    expect(hoisted.registration.passkeyRegisterBegin).toHaveBeenNthCalledWith(2, {
      profileId: "usr_000000000001",
      accessToken: RESTRICTED2,
    });
  });

  it.each([
    ["a server error", Object.assign(new Error("server error"), { status: 500 })],
    ["no answer", new TypeError("Failed to fetch")],
  ])(
    "publishes the account's session when complete's answer is %s after the passkey went in",
    async (_, lost) => {
      await toPasskeyStep();
      const dialog = screen.getByRole("dialog", { name: REGISTER });
      hoisted.registration.passkeyRegisterComplete.mockRejectedValueOnce(lost);
      await userEvent.click(within(dialog).getByRole("button", { name: "Add a passkey" }));
      await within(dialog).findByRole("alert");
      expect(adoptSession).not.toHaveBeenCalled();

      hoisted.registration.passkeyRegisterBegin.mockRejectedValueOnce(
        Object.assign(new Error("unauthorized"), { status: 401 }),
      );
      refreshHeldSession.mockResolvedValue({ held: true, session: sessionWith(ORDINARY) });
      await userEvent.click(within(dialog).getByRole("button", { name: "Add a passkey" }));

      await waitFor(() => expect(adoptSession).toHaveBeenCalledWith(sessionWith(ORDINARY)));
      expect(hoisted.toastSuccess).toHaveBeenCalledWith("Welcome, @ada");
      expect(hoisted.startRegistration).toHaveBeenCalledTimes(1);
      expect(hoisted.registration.passkeyRegisterComplete).toHaveBeenCalledTimes(1);
      expect(within(dialog).queryByRole("heading", { name: RAN_OUT })).toBeNull();
      expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
    },
  );

  it("ends the sign-up when a second 401 follows the renewal", async () => {
    await toPasskeyStep();
    const dialog = screen.getByRole("dialog", { name: REGISTER });
    hoisted.registration.passkeyRegisterBegin.mockRejectedValue(
      Object.assign(new Error("unauthorized"), { status: 401 }),
    );
    refreshHeldSession.mockResolvedValue({ held: true, session: sessionWith(RESTRICTED2) });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add a passkey" }));

    await within(dialog).findByRole("heading", { name: RAN_OUT });
    expect(hoisted.registration.passkeyRegisterBegin).toHaveBeenCalledTimes(2);
    expect(adoptSession).not.toHaveBeenCalled();
    expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
  });

  it("ends the sign-up when the session behind the token is stale (409)", async () => {
    await toPasskeyStep();
    const dialog = screen.getByRole("dialog", { name: REGISTER });
    hoisted.registration.passkeyRegisterComplete.mockRejectedValueOnce({ status: 409 });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add a passkey" }));

    await within(dialog).findByRole("heading", { name: RAN_OUT });
    expect(adoptSession).not.toHaveBeenCalled();
    expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
  });

  it("keeps the step, and its marker, when the renewal gets no answer", async () => {
    await toPasskeyStep();
    reload();
    refreshHeldSession.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mount(null);
    const dialog = await sheet(REGISTER);
    await userEvent.click(await within(dialog).findByRole("button", { name: "Add a passkey" }));

    await within(dialog).findByRole("alert");
    expect(within(dialog).getByRole("button", { name: "Add a passkey" })).toBeTruthy();
    expect(within(dialog).queryByRole("heading", { name: RAN_OUT })).toBeNull();
    expect(localStorage.getItem("osn.signup.enrolling")).not.toBeNull();
  });
});

describe("a session appearing under a kept sign-up", () => {
  it("clears the typed details and the passkey-step marker from storage", async () => {
    const [session, setSession] = createSignal<unknown>(null);
    mount("register", session);
    const dialog = await sheet(REGISTER);
    await fillDetails(dialog, { email: "ada@example.com", handle: "ada", birthdate: "1990-01-01" });
    localStorage.setItem(
      "osn.signup.enrolling",
      JSON.stringify({
        profileId: "usr_000000000001",
        handle: "ada",
        expiresAt: epochMilliseconds() + 60_000,
      }),
    );
    expect(sessionStorage.getItem("osn.signup.draft")).not.toBeNull();
    expect(localStorage.getItem("osn.signup.enrolling")).not.toBeNull();

    setSession(sessionWith(ORDINARY));

    await waitFor(() => expect(sessionStorage.getItem("osn.signup.draft")).toBeNull());
    expect(localStorage.getItem("osn.signup.enrolling")).toBeNull();
  });
});

function watchForTwoDialogs() {
  const seen = { both: false, dialogs: 0 };
  const look = () => {
    const n = document.querySelectorAll('[role="dialog"]').length;
    seen.dialogs = Math.max(seen.dialogs, n);
    if (n > 1) seen.both = true;
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, subtree: true });
  return { seen, stop: () => observer.disconnect() };
}

function frame() {
  return {
    sheets: [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].map((d) => ({
      name: d.getAttribute("aria-label") ?? d.getAttribute("aria-labelledby"),
      transform: getComputedStyle(d).transform,
    })),
    scrims: [...document.querySelectorAll<HTMLElement>("[class*=bg-ui-scrim]")].map(
      (o) => getComputedStyle(o).opacity,
    ),
  };
}

describe("what the email address is used for", () => {
  let showPopover: PropertyDescriptor | undefined;
  let unstyled: HTMLStyleElement | undefined;

  afterEach(() => {
    if (showPopover) Object.defineProperty(HTMLElement.prototype, "showPopover", showPopover);
    showPopover = undefined;
    unstyled?.remove();
    unstyled = undefined;
  });

  for (const api of ["with", "without"] as const) {
    it(`opens over the sign-up sheet, takes a press, stays readable and gives the focus back, ${api} the Popover API`, async () => {
      if (api === "without") {
        showPopover = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
        Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
        unstyled = document.createElement("style");
        unstyled.textContent = "[popover]:not(:popover-open) { display: block; }";
        document.head.append(unstyled);
      }
      const { open } = mount("register");
      const dialog = await sheet(REGISTER);
      await settle();
      const trigger = within(dialog).getByRole("button", {
        name: "What this address is used for",
      });
      trigger.focus();
      await userEvent.keyboard("{Enter}");
      const panel = await waitFor(() => {
        const found = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
        if (!found) throw new Error("no panel");
        return found;
      });
      await settle();
      expect(dialog.contains(panel)).toBe(false);
      const box = panel.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      expect(hit !== null && panel.contains(hit)).toBe(true);
      for (let node: HTMLElement | null = panel; node; node = node.parentElement) {
        expect(node.getAttribute("aria-hidden")).not.toBe("true");
      }
      await userEvent.click(panel);
      await settle();
      expect(open()).toBe("register");
      expect(panel.isConnected).toBe(true);
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(panel.isConnected).toBe(false));
      expect(open()).toBe("register");
      expect(document.activeElement).toBe(trigger);
    });
  }
});

describe("sign-in and create-account", () => {
  it("link to each other", async () => {
    mount("signIn");
    const watch = watchForTwoDialogs();
    let dialog = await sheet(SIGN_IN);
    const first = dialog;
    await userEvent.click(within(dialog).getByRole("button", { name: "Create one" }));
    dialog = await sheet(REGISTER);
    expect(first.isConnected).toBe(false);
    expect(within(dialog).getByText(/Already have an account\?/)).toBeTruthy();
    const second = dialog;
    await userEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));
    dialog = await sheet(SIGN_IN);
    expect(second.isConnected).toBe(false);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: REGISTER })).toBeNull());
    await settle();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    watch.stop();
    expect(watch.seen.both).toBe(false);
  });

  it.each([
    ["light", 390],
    ["dark", 320],
  ] as const)(
    "cross to sign-in from the wait on the emailed link, leaving it (%s, %ipx)",
    async (theme, width) => {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await page.viewport(width, 844);
      hoisted.registration.beginRegistration.mockResolvedValueOnce(begun(1));
      mount("register");
      let dialog = await sheet(REGISTER);
      await fillDetails(dialog, {
        email: "ada@example.com",
        handle: "ada",
        birthdate: "1990-01-01",
      });
      await waitFor(() => expect(send(dialog).disabled).toBe(false));
      await userEvent.click(send(dialog));
      await within(dialog).findByRole("heading", { name: "Check your email" });
      const line = within(dialog).getByText(/Already have an account\?/);
      expect(line.textContent).toBe("Already have an account? Sign in");
      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
      await settle();
      await page.screenshot({ path: `${SHOTS}/wait-sign-in-${width}-${theme}.png` });

      await userEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));
      dialog = await sheet(SIGN_IN);
      expect(sessionStorage.getItem("osn.signup.pending")).toBeNull();
      const field = within(dialog).getByLabelText("Email or @handle");
      const hint = within(dialog).getByText(
        "Account scheduled for deletion? Sign in with its email address.",
      );
      expect(field.getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
      await settle();
      await page.screenshot({ path: `${SHOTS}/sign-in-hint-${width}-${theme}.png` });
    },
  );

  it.each(["no-preference", "reduce"] as const)(
    "swaps one sheet for the other with no frame showing both (motion: %s)",
    async (motion) => {
      await commands.emulateMedia({ reducedMotion: motion });
      await page.viewport(390, 844);
      mount("signIn");
      const watch = watchForTwoDialogs();
      const dialog = await sheet(SIGN_IN);
      await settle();
      await userEvent.click(within(dialog).getByRole("button", { name: "Create one" }));
      const frames: ReturnType<typeof frame>[] = [];
      for (let t = 0; t <= 600; t += 40) {
        frames.push(frame());
        await new Promise((r) => setTimeout(r, 40));
      }
      watch.stop();
      expect(frames.some((f) => f.sheets.length > 1 || f.scrims.length > 1)).toBe(false);
      expect(watch.seen.both).toBe(false);
      expect(frames.at(-1)?.sheets.length).toBe(1);
    },
  );
});

describe("worst-case content at 320px", () => {
  it("lets a 30-character handle in the passkey line and a 254-character email in the draft break inside the sheet", async () => {
    await page.viewport(320, 844);
    const handle = "a".repeat(30);
    const email = `${"x".repeat(64)}@${"y".repeat(63)}.${"z".repeat(63)}.${"w".repeat(61)}`;
    expect(email.length).toBe(254);
    sessionStorage.setItem(
      "osn.signup.draft",
      JSON.stringify({ email, handle, birthdate: "1990-01-01", displayName: "" }),
    );
    mount("register");
    let dialog = await sheet(REGISTER);
    await settle();
    expect(valueOf(within(dialog).getByLabelText("Email"))).toBe(email);
    const fits = () => {
      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    };
    fits();
    await page.screenshot({ path: `${SHOTS}/details-long-email-320.png` });

    hoisted.registration.beginRegistration.mockResolvedValueOnce(begun(1));
    await waitFor(() => expect(send(dialog).disabled).toBe(false));
    await userEvent.click(send(dialog));
    await within(dialog).findByRole("heading", { name: "Check your email" });
    hoisted.registration.registrationStatus.mockResolvedValue(completed(handle));
    window.dispatchEvent(new Event("focus"));
    await within(dialog).findByRole("button", { name: "Add a passkey" });
    await settle();
    dialog = screen.getByRole("dialog", { name: REGISTER });
    const named = within(dialog).getByText(`@${handle}`);
    expect(named.getBoundingClientRect().right).toBeLessThanOrEqual(
      dialog.getBoundingClientRect().right,
    );
    fits();
    await page.screenshot({ path: `${SHOTS}/passkey-long-handle-320.png` });
  });
});

describe("each screen", () => {
  const WIDTHS = [320, 768] as const;
  const THEMES = ["light", "dark"] as const;

  for (const theme of THEMES) {
    it.each(WIDTHS)(`at %ipx (${theme})`, async (width) => {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await page.viewport(width, width < 768 ? 844 : 1024);
      const shot = async (name: string) => {
        await settle();
        await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });
      };

      mount("signIn");
      let dialog = await sheet(SIGN_IN);
      await shot("sign-in");
      await userEvent.click(within(dialog).getByRole("button", { name: "Create one" }));
      dialog = await sheet(REGISTER);
      await shot("details");

      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);

      await fillDetails(dialog, { email: "ada@example.com", handle: "ada" });
      await userEvent.fill(within(dialog).getByLabelText("Date of birth"), "2999-01-01");
      await within(dialog).findByText("That date is in the future. Enter your date of birth.");
      await shot("details-future-date");

      await fillDetails(dialog, { birthdate: "1990-01-01", name: "Ada" });
      await waitFor(() => expect(send(dialog).disabled).toBe(false));
      await shot("details-filled");

      hoisted.registration.beginRegistration.mockResolvedValueOnce(begun(1));
      await userEvent.click(send(dialog));
      await within(dialog).findByRole("heading", { name: "Check your email" });
      await shot("verify");

      hoisted.registration.registrationStatus.mockResolvedValue(completed("ada"));
      window.dispatchEvent(new Event("focus"));
      await within(dialog).findByRole("button", { name: "Add a passkey" });
      await shot("passkey");
      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    });
  }
});
