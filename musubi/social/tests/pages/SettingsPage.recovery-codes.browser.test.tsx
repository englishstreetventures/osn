import { AuthContext } from "@osn/client/solid";
import { Button } from "@shared/ui/ui/button";
import { useNavigate, type Navigator, type RouteSectionProps } from "@solidjs/router";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { createSignal } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";
import { expectCopyGlyph } from "../test-support/copy-glyph";

type Status = { active: number; total: number; generatedAt: number | null };

const fixture = vi.hoisted(() => ({
  status: { active: 0, total: 0, generatedAt: null } as {
    active: number;
    total: number;
    generatedAt: number | null;
  },
  statusReads: 0,
  statusFails: false,
  statusGate: null as Promise<void> | null,
  generateGate: null as Promise<void> | null,
}));

const CODES = Array.from(
  { length: 10 },
  (_, i) => `3f9a-0c1b-77de-a${String(i).padStart(3, "0")}-4e2c-8b1d-9a0f-55e1`,
);

vi.mock("@osn/auth-ui/ProfileOnboarding", () => ({ ProfileOnboarding: () => null }));
vi.mock("../../src/components/SignedOutNote", () => ({
  SignedOutNote: (p: { children: unknown }) => (
    <p data-testid="signed-out">{p.children as string}</p>
  ),
}));
vi.mock("../../src/lib/authClients", () => ({
  accountClient: {},
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
  passkeysClient: { list: () => Promise.resolve({ passkeys: [] }) },
  stepUpClient: {
    passkeyBegin: () => Promise.resolve({ options: { challenge: "abc" } }),
    passkeyComplete: () => Promise.resolve({ token: "stpup_x", expiresIn: 300 }),
    emailBegin: () => new Promise(() => {}),
    emailStatus: () => new Promise(() => {}),
  },
  totpClient: { status: () => Promise.resolve({ enrolled: false }) },
  sessionsClient: {
    list: () =>
      Promise.resolve({
        sessions: [
          {
            id: "aaaa000000000001",
            uaLabel: "Firefox on macOS",
            signedInAt: 1_700_000_000,
            lastUsedAt: 1_700_000_100,
            expiresAt: 1_702_592_000,
            isCurrent: true,
          },
        ],
      }),
  },
  recoveryClient: {
    getRecoveryCodesStatus: async () => {
      fixture.statusReads += 1;
      if (fixture.statusGate) await fixture.statusGate;
      if (fixture.statusFails) throw new Error("status unavailable");
      return { ...fixture.status };
    },
    generateRecoveryCodes: async () => {
      if (fixture.generateGate) await fixture.generateGate;
      fixture.status = { active: 10, total: 10, generatedAt: 1_780_000_000 };
      return { codes: CODES };
    },
  },
}));
vi.mock("../../src/lib/webauthn-ceremony", () => ({
  runPasskeyCeremony: () => Promise.resolve({ id: "cred", rawId: "cred" }),
}));
vi.mock("../../src/lib/webauthn-registration", () => ({ runPasskeyRegistration: () => {} }));

import { RecoveryCodesPrompt } from "../../src/components/RecoveryCodesPrompt";
import { SettingsPage } from "../../src/pages/SettingsPage";

const SHOTS = "../../../../e2e-artifacts/musubi-recovery-codes";

const LEAVE = "Leave without saving your codes?";
const PROMPT = "Set up recovery codes";

let serial = 0;
function signIn(options: { loading?: boolean } = {}) {
  serial += 1;
  const profileId = `prof_rc${serial}`;
  const accessToken = `header.${btoa(JSON.stringify({ sub: profileId }))}.signature`;
  const held = { accessToken, idToken: null, expiresAt: 0, scopes: [] };
  const [current, setCurrent] = createSignal<typeof held | null | undefined>(
    options.loading ? undefined : held,
  );
  const session = Object.defineProperties(() => current(), {
    state: { get: () => (current() === undefined ? "pending" : "ready") },
    loading: { get: () => current() === undefined },
    error: { value: undefined },
    latest: { get: () => current() },
    refetch: { value: () => {} },
    mutate: { value: () => {} },
  });
  const ready = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    profileId,
    value: {
      session,
      sessionError: () => undefined,
      profiles: ready([]),
      maxProfiles: () => 5,
      mainProfileId: () => null,
      activeProfileId: () => profileId,
    },
    land: () => setCurrent(held),
    end: () => setCurrent(null),
  };
}

function mount(path = "/settings#security", account = signIn(), options = { prompt: true }) {
  let navigate: Navigator | undefined;
  function Root(props: RouteSectionProps) {
    navigate = useNavigate();
    return (
      <>
        <nav aria-label="App">
          <a href="/connections">Connections</a>
        </nav>
        {options.prompt && <RecoveryCodesPrompt profileId={account.profileId} />}
        {props.children}
      </>
    );
  }
  const { history } = renderAt(
    path,
    [
      { path: "/settings", component: SettingsPage },
      { path: "/connections", component: () => <h1>Connections</h1> },
    ],
    {
      root: Root,
      wrapper: (props) => (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the page reads three fields
        <AuthContext value={account.value as any}>{props.children}</AuthContext>
      ),
    },
  );
  return { history, account, navigate: (to: string) => navigate!(to) };
}

async function settle() {
  await vi.waitFor(() => expect(document.querySelector("[data-starting-style]")).toBeNull());
  const ending = document.getAnimations().filter((a) => {
    const end = a.effect?.getComputedTiming().endTime;
    return typeof end === "number" && Number.isFinite(end) && end <= 5_000;
  });
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

const generateButton = () =>
  waitFor(() => {
    const button = screen.getByRole("button", {
      name: /^Generate (recovery|new) codes$/,
    }) as HTMLButtonElement;
    if (button.disabled) throw new Error("still checking");
    return button;
  });

async function generate() {
  await userEvent.click(await generateButton());
  const first = await waitFor(() =>
    screen.getByRole("dialog", { name: /^(Generate a new set\?|Confirm it's you)$/ }),
  );
  const rotate = within(first).queryByRole("button", { name: "Generate new set" });
  if (rotate) await userEvent.click(rotate);
  const stepUp = await waitFor(() => screen.getByRole("dialog", { name: "Confirm it's you" }));
  await userEvent.click(
    await waitFor(() => within(stepUp).getByRole("button", { name: "Use passkey" })),
  );
  await waitFor(() => screen.getByText(CODES[0]!));
  await sheetGone();
}

const saveCodes = () => userEvent.click(screen.getByText("I've saved these codes somewhere safe."));

async function sheetGone() {
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await settle();
  await waitFor(() => screen.getByRole("link", { name: "Connections" }));
}

const leaveSheet = () => waitFor(() => screen.getByRole("dialog", { name: LEAVE }));
const heading = () => screen.getByRole("heading", { name: "Recovery codes" });
const settingsTab = (name: string) =>
  within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("button", {
    name,
  });

const copyStatus = () => screen.getByRole("status");

function rgb(color: string): number[] {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data];
}

beforeAll(async () => {
  await import("../../src/components/SecuritySection");
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.classList.remove("dark");
  fixture.status = { active: 0, total: 0, generatedAt: null };
  fixture.statusReads = 0;
  fixture.statusFails = false;
  fixture.statusGate = null;
  fixture.generateGate = null;
  await page.viewport(414, 896);
});

describe("new codes left unsaved", () => {
  it("are asked about before a link leaves them, and Cancel keeps them on screen", async () => {
    const { history } = mount();
    await generate();
    await waitFor(() => expect(document.activeElement).toBe(heading()));

    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    const sheet = await leaveSheet();
    const cancel = within(sheet).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    const line = document.getElementById(cancel.getAttribute("aria-describedby") ?? "");
    expect(line?.textContent).toContain("You won't see these codes again");
    expect(line?.textContent).toContain("any codes you had before have stopped working");

    await userEvent.click(cancel);
    await sheetGone();
    expect(screen.getByText(CODES[0]!)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Connections" })).toBeNull();
    expect(history.get()).toBe("/settings#security");
  });

  it("stay on Escape; a Settings tab asks too, and Leave goes to it", async () => {
    const { history } = mount();
    await generate();

    await userEvent.click(settingsTab("Account"));
    await leaveSheet();
    await userEvent.keyboard("{Escape}");
    await sheetGone();
    expect(screen.getByText(CODES[0]!)).toBeTruthy();
    expect(history.get()).toBe("/settings#security");

    await userEvent.click(settingsTab("Account"));
    const sheet = await leaveSheet();
    await settle();
    await userEvent.click(within(sheet).getByRole("button", { name: "Leave" }));
    expect(sheet.isConnected).toBe(true);
    expect(sheet.getAnimations({ subtree: true }).some((a) => a.playState === "running")).toBe(
      true,
    );
    expect(history.get()).toBe("/settings#security");
    await waitFor(() => expect(history.get()).toBe("/settings#account"));
    await sheetGone();
    expect(screen.queryByText(CODES[0]!)).toBeNull();
    expect(screen.getByText("Email")).toBeTruthy();

    await userEvent.click(settingsTab("Security"));
    await waitFor(() => expect(history.get()).toBe("/settings#security"));
    expect(screen.queryByRole("dialog", { name: LEAVE })).toBeNull();
  });

  it("leave once the question's exit has run, when its slide never finishes", async () => {
    const { history } = mount();
    await generate();
    await userEvent.click(settingsTab("Account"));
    const sheet = await leaveSheet();
    await settle();
    let closed = 0;
    const hold = (event: TransitionEvent) => {
      if (event.target !== sheet || !sheet.hasAttribute("data-ending-style")) return;
      if (!closed) closed = performance.now();
      for (const run of sheet.getAnimations()) run.pause();
    };
    document.addEventListener("transitionrun", hold, true);
    try {
      await userEvent.click(within(sheet).getByRole("button", { name: "Leave" }));
      await waitFor(() => expect(history.get()).toBe("/settings#account"), {
        timeout: 3000,
        interval: 10,
      });
    } finally {
      document.removeEventListener("transitionrun", hold, true);
    }
    expect(closed, "the question started no slide out").toBeGreaterThan(0);
    expect(performance.now() - closed).toBeLessThan(600);
  });

  it("refuse a second move asked while the question is open; Leave runs only the first", async () => {
    const { history, navigate } = mount();
    await generate();
    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    const sheet = await leaveSheet();

    navigate("/settings#account");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(history.get()).toBe("/settings#security");

    await userEvent.click(within(sheet).getByRole("button", { name: "Leave" }));
    await waitFor(() => screen.getByRole("heading", { name: "Connections" }));
    await waitFor(() => expect(history.get()).toBe("/connections"));
  });

  it("are not left by a question the view takes away as it goes", async () => {
    const { history, account } = mount();
    await generate();
    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    await leaveSheet();

    account.end();
    await waitFor(() => screen.getByTestId("signed-out"));
    await sheetGone();
    expect(history.get()).toBe("/settings#security");
    expect(screen.queryByRole("heading", { name: "Connections" })).toBeNull();
  });

  it("are asked about when a move comes while Generate's request is out", async () => {
    const { history } = mount();
    let release!: () => void;
    fixture.generateGate = new Promise<void>((resolve) => (release = resolve));
    await userEvent.click(await generateButton());
    const stepUp = await waitFor(() => screen.getByRole("dialog", { name: "Confirm it's you" }));
    await userEvent.click(
      await waitFor(() => within(stepUp).getByRole("button", { name: "Use passkey" })),
    );
    await waitFor(() => screen.getByRole("button", { name: "Generating…" }));
    await sheetGone();

    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    expect(history.get()).toBe("/settings#security");
    release();
    const sheet = await leaveSheet();
    expect(screen.getByText(CODES[0]!)).toBeTruthy();
    await userEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await sheetGone();
    expect(history.get()).toBe("/settings#security");
    expect(screen.queryByRole("heading", { name: "Connections" })).toBeNull();
  });

  it("are not asked about once ticked as saved, and are again once unticked", async () => {
    const { history } = mount();
    await generate();
    await saveCodes();
    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    await waitFor(() => screen.getByRole("heading", { name: "Connections" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(history.get()).toBe("/connections");

    cleanup();
    const again = mount();
    await generate();
    await saveCodes();
    await saveCodes();
    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    await leaveSheet();
    expect(again.history.get()).toBe("/settings#security");
  });

  it("are not asked about once saved, and Done leaves focus on the panel", async () => {
    const { history } = mount();
    await generate();
    await saveCodes();
    const done = screen.getByRole("button", { name: "Done" });
    expect(done.getBoundingClientRect().width).toBeLessThan(
      done.parentElement!.getBoundingClientRect().width - 8,
    );
    await userEvent.click(done);
    await waitFor(() => expect(document.activeElement).toBe(heading()));

    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    await waitFor(() => screen.getByRole("heading", { name: "Connections" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(history.get()).toBe("/connections");
  });
});

describe("a new set asked for and then not confirmed", () => {
  it("puts the focus back on Generate once the step-up is cancelled", async () => {
    fixture.status = { active: 10, total: 10, generatedAt: 1_780_000_000 };
    mount();
    const opener = await generateButton();
    await userEvent.click(opener);
    const confirm = await waitFor(() =>
      screen.getByRole("dialog", { name: "Generate a new set?" }),
    );
    await userEvent.click(within(confirm).getByRole("button", { name: "Generate new set" }));
    const stepUp = await waitFor(() => screen.getByRole("dialog", { name: "Confirm it's you" }));
    await settle();
    await userEvent.click(within(stepUp).getByRole("button", { name: "Cancel" }));
    await sheetGone();
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});

describe("the codes", () => {
  function textRects(li: HTMLElement) {
    const range = document.createRange();
    range.selectNodeContents(li);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    const lines = new Set(rects.map((r) => Math.round(r.top))).size;
    return { lines, box: range.getBoundingClientRect() };
  }

  it.each([320, 390, 768])(
    "fit inside the well in one column, none touching another (%ipx)",
    async (width) => {
      await page.viewport(width, 1000);
      mount();
      await generate();
      const items = screen.getAllByRole("listitem").filter((li) => CODES.includes(li.textContent!));
      expect(items).toHaveLength(10);
      const list = items[0]!.closest("ul")!;
      const edge = list.getBoundingClientRect();
      const texts = items.map(textRects);
      for (const { lines, box } of texts) {
        expect(lines).toBeLessThanOrEqual(width < 768 ? 2 : 1);
        expect(lines).toBeGreaterThanOrEqual(1);
        expect(box.left).toBeGreaterThanOrEqual(edge.left - 0.5);
        expect(box.right).toBeLessThanOrEqual(edge.right + 0.5);
      }
      for (const [i, a] of texts.entries()) {
        for (const b of texts.slice(i + 1)) {
          const apart =
            a.box.right <= b.box.left ||
            b.box.right <= a.box.left ||
            a.box.bottom <= b.box.top ||
            b.box.bottom <= a.box.top;
          expect(apart).toBe(true);
        }
      }
      const columns = new Set(texts.map(({ box }) => Math.round(box.left)));
      expect(columns.size).toBe(1);
      expect(list.getAttribute("translate")).toBe("no");
      await settle();
      await page.screenshot({ path: `${SHOTS}/codes-lines-${width}.png` });
    },
  );
});

describe("Copy", () => {
  it("says Copied in a region drawn before the press; a refused write says so, and goes with the codes", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await page.viewport(320, 844);
    mount();
    await generate();
    const status = copyStatus();
    expect(status.textContent).toBe("");
    expect(status.closest("button")).toBeNull();
    const boxBelowCopy = () =>
      screen
        .getByRole("checkbox", { name: "I've saved these codes somewhere safe." })
        .getBoundingClientRect().top -
      screen.getByRole("button", { name: "Copy" }).getBoundingClientRect().top;
    const before = boxBelowCopy();

    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(copyStatus().textContent).toBe("Copied"));
    expect(copyStatus()).toBe(status);
    expect(write).toHaveBeenCalledWith(CODES.join("\n"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(boxBelowCopy()).toBe(before);
    expect((screen.getByRole("button", { name: "Copy" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(copyStatus().textContent).toBe("Copied\u00a0"));

    write.mockRejectedValue(new DOMException("Write permission denied.", "NotAllowedError"));
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toContain(
      "Couldn't copy the codes. Copy them by hand or download the .txt.",
    );
    expect(alert.textContent).not.toContain("permission");
    expect(copyStatus().textContent).toBe("");

    await saveCodes();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await generateButton();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the count", () => {
  const RUNNING_LOW = "You're running low on recovery codes.";
  const USED_UP = "You've used every recovery code.";
  const NONE = "You don't have any recovery codes yet.";

  it.each<[string, Status, string | null]>([
    ["3 of 10 left", { active: 3, total: 10, generatedAt: 1_780_000_000 }, RUNNING_LOW],
    ["1 of 10 left", { active: 1, total: 10, generatedAt: 1_780_000_000 }, RUNNING_LOW],
    ["0 of 10 left", { active: 0, total: 10, generatedAt: 1_780_000_000 }, USED_UP],
    ["4 of 10 left", { active: 4, total: 10, generatedAt: 1_780_000_000 }, null],
    ["no set", { active: 0, total: 0, generatedAt: null }, NONE],
  ])("with %s warns as it should", async (_, status, words) => {
    fixture.status = status;
    mount();
    await generateButton();
    const notes = [RUNNING_LOW, USED_UP, NONE].filter((w) =>
      screen.queryByText(w, { exact: false }),
    );
    expect(notes).toEqual(words ? [words] : []);
  });

  it.each<[string, Status | "unread", "default" | "secondary"]>([
    ["no set", { active: 0, total: 0, generatedAt: null }, "default"],
    ["a set held", { active: 7, total: 10, generatedAt: 1_780_000_000 }, "secondary"],
    ["every code used", { active: 0, total: 10, generatedAt: 1_780_000_000 }, "secondary"],
    ["a count unread", "unread", "secondary"],
  ])("with %s draws Generate %s, at its own width", async (_, status, variant) => {
    if (status === "unread") fixture.statusFails = true;
    else fixture.status = status;
    mount();
    const button = await generateButton();
    await settle();
    render(() => (
      <Button variant={variant} data-testid="probe">
        probe
      </Button>
    ));
    const probe = getComputedStyle(screen.getByTestId("probe"));
    const drawn = getComputedStyle(button);
    expect([rgb(drawn.backgroundColor), rgb(drawn.color)]).toEqual([
      rgb(probe.backgroundColor),
      rgb(probe.color),
    ]);
    const column = button.parentElement!.getBoundingClientRect();
    expect(button.getBoundingClientRect().width).toBeLessThan(column.width - 8);
  });
});

describe("the recovery-code prompt", () => {
  it("keeps quiet on Settings, stays while a set is left unsaved, and goes once one is saved", async () => {
    const { navigate } = mount("/connections");
    await waitFor(() => screen.getByText(PROMPT));

    navigate("/settings#account");
    await waitFor(() => screen.getByText("Email"));
    expect(screen.queryByText(PROMPT)).toBeNull();
    const tabsTop = screen
      .getByRole("navigation", { name: "Settings sections" })
      .getBoundingClientRect().top;
    await userEvent.click(settingsTab("Security"));
    await generateButton();
    expect(screen.queryByText(PROMPT)).toBeNull();
    expect(
      screen.getByRole("navigation", { name: "Settings sections" }).getBoundingClientRect().top,
    ).toBe(tabsTop);

    await generate();
    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    await userEvent.click(within(await leaveSheet()).getByRole("button", { name: "Leave" }));
    await waitFor(() => screen.getByRole("heading", { name: "Connections" }));
    expect(screen.getByText(PROMPT)).toBeTruthy();

    navigate("/settings#security");
    await generate();
    await saveCodes();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await userEvent.click(screen.getByRole("link", { name: "Connections" }));
    await waitFor(() => screen.getByRole("heading", { name: "Connections" }));
    expect(screen.queryByText(PROMPT)).toBeNull();
  });
});

describe("a cold load", () => {
  it("reads nothing until the session is ready, then holds the count's place", async () => {
    const account = signIn({ loading: true });
    mount("/settings#security", account, { prompt: false });
    await settle();
    await page.screenshot({ path: `${SHOTS}/cold-load-session-loading.png` });
    expect(fixture.statusReads).toBe(0);
    expect(screen.queryByRole("heading", { name: "Recovery codes" })).toBeNull();

    let release!: () => void;
    fixture.statusGate = new Promise<void>((resolve) => (release = resolve));
    account.land();
    const title = await waitFor(heading);
    await waitFor(() => expect(fixture.statusReads).toBe(1));
    const panel = title.parentElement!;
    const busy = panel.querySelector("[aria-busy='true']")!;
    expect(busy).not.toBeNull();
    const placeholder = busy.querySelector("[aria-hidden='true']")!;
    expect(placeholder.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(busy.textContent).toBe("");

    release();
    await waitFor(() => within(panel).getByText(/You don't have any recovery codes yet/));
    expect(panel.querySelector("[aria-busy='true']")).toBeNull();
  });
});

describe("each screen", () => {
  const WIDTHS = [320, 768] as const;
  const THEMES = ["light", "dark"] as const;

  function expectFits() {
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    for (const dialog of screen.queryAllByRole("dialog")) {
      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    }
  }

  for (const theme of THEMES) {
    it.each(WIDTHS)(
      `at %ipx (${theme})`,
      async (width) => {
        document.documentElement.classList.toggle("dark", theme === "dark");
        await page.viewport(width, width < 768 ? 844 : 1024);
        const shot = async (name: string) => {
          await settle();
          expectFits();
          screen
            .queryByRole("heading", { name: "Recovery codes", hidden: true })
            ?.scrollIntoView({ block: "start" });
          await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });
        };
        const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();

        const { navigate } = mount("/connections");
        await waitFor(() => screen.getByText(PROMPT));
        await shot("prompt");

        navigate("/settings#security");
        await generateButton();
        await shot("no-codes");

        await generate();
        await shot("new-codes");
        const copy = screen.getByRole("button", { name: "Copy" });
        const glyph = expectCopyGlyph(copy, "Copy");
        const subtle = document.createElement("span");
        subtle.style.color = "var(--subtle)";
        document.body.append(subtle);
        expect(getComputedStyle(glyph).color).toBe(getComputedStyle(subtle).color);
        subtle.remove();
        await page.screenshot({
          path: `${SHOTS}/copy-row-${width}-${theme}.png`,
          element: copy.parentElement!,
        });
        await userEvent.click(screen.getByRole("button", { name: "Copy" }));
        await waitFor(() => expect(copyStatus().textContent?.trim()).toBe("Copied"));
        await shot("copied");
        write.mockRejectedValue(new Error("denied"));
        await userEvent.click(screen.getByRole("button", { name: "Copy" }));
        await waitFor(() => screen.getByRole("alert"));
        await shot("copy-refused");

        await userEvent.click(screen.getByRole("link", { name: "Connections" }));
        const sheet = await leaveSheet();
        await shot("leave");
        await userEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
        await sheetGone();

        await saveCodes();
        await userEvent.click(screen.getByRole("button", { name: "Done" }));
        await generateButton();
        await shot("codes-held");

        await userEvent.click(await generateButton());
        await waitFor(() => screen.getByRole("dialog", { name: "Generate a new set?" }));
        await shot("rotate");
        await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
        await sheetGone();

        cleanup();
        fixture.status = { active: 3, total: 10, generatedAt: 1_780_000_000 };
        mount();
        await generateButton();
        await shot("running-low");

        cleanup();
        fixture.status = { active: 0, total: 10, generatedAt: 1_780_000_000 };
        mount();
        await generateButton();
        await shot("used-up");
      },
      60_000,
    );
  }
});
