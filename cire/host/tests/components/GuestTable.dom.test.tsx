import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

const writeText = vi.fn<(t: string) => Promise<void>>();

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

vi.mock("../../src/lib/osn", () => ({ CIRE_WEB_URL: "https://guests.test" }));

const downloadBlobMock = vi.fn();
vi.mock("../../src/lib/download", () => ({
  downloadBlob: (name: string, blob: Blob) => downloadBlobMock(name, blob),
  downloadCsv: vi.fn(),
}));

import GuestTable from "../../src/components/GuestTable";
import { ViewBarContext, type ViewBarContextValue } from "../../src/components/ViewBar";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache, guestsAccessor } from "../../src/lib/guests-store";
import {
  __resetHouseholdsCache,
  ensureHouseholdsLoaded,
  hasCachedHouseholds,
} from "../../src/lib/households-store";
import { __resetInviteCache, inviteAccessor } from "../../src/lib/invite-store";
import { CODE_CHANGED_MESSAGE } from "../../src/lib/mark-shared";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../test-support/mocks";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const GUESTS = [
  {
    familyId: "fam_a",
    publicId: "SHARMA-WIDGET-AB3K9-X7QPM",
    familyName: "Sharma",
    firstName: "Ada",
    lastName: "Sharma",
    events: ["evt_1"],
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
  {
    familyId: "fam_b",
    publicId: "JONES-KITE-77Q2",
    familyName: "Jones",
    firstName: "Bo",
    lastName: "Jones",
    events: [],
    codeSharedAt: 1_700_000_000_000,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
];

const EVENTS = [{ id: "evt_1", name: "Ceremony", slug: "ceremony", sortOrder: 0 }];

function primeLoad(inviteMessage: string | null = null) {
  authFetchMock
    .mockResolvedValueOnce(json(GUESTS))
    .mockResolvedValueOnce(json(EVENTS))
    .mockResolvedValueOnce(json({ inviteMessage }));
}

describe("GuestTable", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    writeText.mockReset();
    downloadBlobMock.mockReset();
    __resetGuestsCache();
    __resetEventsCache();
    __resetHouseholdsCache();
  });

  async function mountAndLeave() {
    primeLoad();
    const { unmount } = render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    unmount();
  }

  function withClipboard() {
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
  }

  it("lists a guest's events in the order they are sent, which is by date", async () => {
    authFetchMock
      .mockResolvedValueOnce(json([{ ...GUESTS[0]!, events: ["evt_2", "evt_3", "evt_1"] }]))
      .mockResolvedValueOnce(
        json([
          { id: "evt_1", name: "Ceremony", slug: "ceremony", sortOrder: 0 },
          { id: "evt_2", name: "Welcome dinner", slug: "welcome-dinner", sortOrder: 2 },
          { id: "evt_3", name: "Haldi", slug: "haldi", sortOrder: 1 },
        ]),
      )
      .mockResolvedValueOnce(json({ inviteMessage: null }));
    render(() => <GuestTable weddingId="wed_a" weddingName="N & S" weddingSlug="n-s" canManage />);
    const last = await screen.findByText(/Ceremony/);
    expect(last.closest("p")!.textContent).toBe("Welcome dinner·Haldi·Ceremony");
  });

  it("says of each address that is held back why, and of a guest without one that an unsubscribe took it", async () => {
    const guest = (firstName: string, more: object) => ({
      ...GUESTS[0]!,
      guestId: `gst_${firstName}`,
      firstName,
      email: `${firstName.toLowerCase()}@example.test`,
      emailSource: "organiser_attested",
      emailOptedOut: false,
      emailUnsubscribed: false,
      ...more,
    });
    authFetchMock
      .mockResolvedValueOnce(
        json([
          guest("Plain", {}),
          guest("Opted", { emailOptedOut: true }),
          guest("Asked", { emailUnsubscribed: true }),
          guest("Both", { emailOptedOut: true, emailUnsubscribed: true }),
          guest("Gone", { email: null, emailSource: null, emailUnsubscribed: true }),
          guest("None", { email: null, emailSource: null }),
          guest("Own", { emailSource: "guest" }),
        ]),
      )
      .mockResolvedValueOnce(json(EVENTS))
      .mockResolvedValueOnce(json({ inviteMessage: null }));
    const { container } = render(() => (
      <GuestTable
        weddingId="wed_1"
        canEdit
        canManage
        weddingName="Ada and Bo"
        weddingSlug="ada-and-bo"
      />
    ));
    await screen.findByText(/plain@example\.test/);
    const lines = [...container.querySelectorAll("span.block")]
      .map((line) => line.textContent?.replaceAll(/\s+/g, " ").trim())
      .filter((text) => /@example\.test|unsubscribed/.test(text ?? ""));
    expect(lines).toEqual([
      "plain@example.test · added by a host",
      "opted out: no wedding email goes here · opted@example.test · added by a host",
      "unsubscribed: the guest must confirm first · asked@example.test · added by a host",
      "opted out: no wedding email goes here · both@example.test · added by a host",
      "unsubscribed from wedding emails",
      "own@example.test · added by the guest",
    ]);
    expect(
      [...container.querySelectorAll("span.block[title]")].map((line) =>
        line.getAttribute("title"),
      ),
    ).toEqual([
      "plain@example.test · added by a host",
      "opted out: no wedding email goes here · opted@example.test · added by a host",
      "unsubscribed: the guest must confirm first · asked@example.test · added by a host",
      "opted out: no wedding email goes here · both@example.test · added by a host",
      "unsubscribed from wedding emails",
      "own@example.test · added by the guest",
    ]);
  });

  it("holds the panel until the guest list arrives", async () => {
    let answer: () => void = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    authFetchMock.mockImplementation(async (url: string) => {
      await gate;
      if (String(url).endsWith("/guests")) return json(GUESTS);
      if (String(url).endsWith("/events")) return json(EVENTS);
      return json({ inviteMessage: null });
    });
    const released = vi.fn();
    const bar: ViewBarContextValue = {
      mount: () => undefined,
      panelWidth: () => null,
      hold: () => released,
      replaceTabs: () => () => {},
    };
    render(() => (
      <ViewBarContext value={bar}>
        <GuestTable
          weddingId="wed_a"
          canManage
          weddingName="Nadia & Sam"
          weddingSlug="nadia-sam-abc123"
        />
      </ViewBarContext>
    ));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalled());
    expect(released).not.toHaveBeenCalled();

    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();

    answer();
    await waitFor(() => expect(released).toHaveBeenCalledTimes(1));
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("copies the invite message with the link + family code and marks shared", async () => {
    withClipboard();
    primeLoad();
    authFetchMock.mockResolvedValueOnce(json({ familyId: "fam_a", codeSharedAt: 1 }));

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        canEdit
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    const copyButtons = screen.getAllByRole("button", { name: /Copy message/i });
    fireEvent.click(copyButtons[0]!);

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0]![0];
    expect(copied).toContain("Nadia & Sam");
    expect(copied).toContain("https://guests.test/cire/invite?slug=nadia-sam-abc123");
    expect(copied).toContain("SHARMA-WIDGET-AB3K9-X7QPM");

    await waitFor(() =>
      expect(
        authFetchMock.mock.calls.some(
          (c) =>
            String(c[0]) ===
              "https://api.test/api/organiser/weddings/wed_a/families/fam_a/mark-shared" &&
            (c[1] as RequestInit | undefined)?.method === "POST",
        ),
      ).toBe(true),
    );
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("keeps a copied household Sent when Households is left and opened again", async () => {
    withClipboard();
    primeLoad();
    authFetchMock.mockResolvedValueOnce(json({ familyId: "fam_a", codeSharedAt: 1 }));
    const { unmount } = render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        canEdit
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    expect(screen.getAllByText("Sent")).toHaveLength(1);
    fireEvent.click(screen.getAllByRole("button", { name: /Copy message/i })[0]!);
    await waitFor(() => expect(screen.getAllByText("Sent")).toHaveLength(2));
    await waitFor(() =>
      expect(guestsAccessor("wed_a")()!.find((r) => r.familyId === "fam_a")!.codeSharedAt).toBe(1),
    );
    unmount();

    authFetchMock.mockResolvedValueOnce(json({ inviteMessage: null }));
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        canEdit
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    expect(screen.getAllByText("Sent")).toHaveLength(2);
  });

  it("keeps an owner's copy Sent and quiet when the server does not record it", async () => {
    withClipboard();
    primeLoad();
    authFetchMock.mockResolvedValueOnce(json({ error: "boom" }, 500));
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        canEdit
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    const copy = screen.getAllByRole("button", { name: /Copy message/i })[0]!;
    await waitFor(() => expect((copy as HTMLButtonElement).disabled).toBe(false));

    fireEvent.click(copy);

    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/mark-shared"))).toBe(
        true,
      ),
    );
    expect(screen.getAllByText("Sent")).toHaveLength(2);
    expect(toastSuccess).toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("marks a household sent for an editor co-host too", async () => {
    withClipboard();
    primeLoad();
    authFetchMock.mockResolvedValueOnce(json({ familyId: "fam_a", codeSharedAt: 1 }));

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage={false}
        canEdit
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    const copy = screen.getAllByRole("button", { name: /Copy message/i })[0]!;
    await waitFor(() => expect((copy as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(copy);

    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/mark-shared"))).toBe(
        true,
      ),
    );
    expect(screen.getAllByText("Sent")).toHaveLength(2);
  });

  it("says so and shows the new code, not sent, when the copied one has been replaced", async () => {
    withClipboard();
    primeLoad();
    authFetchMock.mockResolvedValueOnce(json({ error: "code_changed" }, 409));
    authFetchMock.mockResolvedValueOnce(
      json(
        GUESTS.map((row) =>
          row.familyId === "fam_a" ? Object.assign({}, row, { publicId: "SHARMA-NEW-1111" }) : row,
        ),
      ),
    );
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        canEdit
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    const copy = screen.getAllByRole("button", { name: /Copy message/i })[0]!;
    await waitFor(() => expect((copy as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(copy);

    await waitFor(() => expect(screen.getAllByText("SHARMA-NEW-1111").length).toBeGreaterThan(0));
    expect(toastError).toHaveBeenCalledWith(CODE_CHANGED_MESSAGE);
    expect(screen.getAllByText("Sent")).toHaveLength(1);
  });

  it("marks nothing sent for a viewer, who may copy but not record it", async () => {
    withClipboard();
    primeLoad();

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage={false}
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    const copy = screen.getAllByRole("button", { name: /Copy message/i })[0]!;
    await waitFor(() => expect((copy as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(copy);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(writeText.mock.calls[0]![0]).toContain("SHARMA-WIDGET-AB3K9-X7QPM");
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/mark-shared"))).toBe(false);
    expect(screen.getAllByText("Sent")).toHaveLength(1);
  });

  it("offers an owner the guests download alone, and no one else any", async () => {
    primeLoad();
    const { unmount } = render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage={false}
        canEdit
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /^Download/i })).toBeNull();
    unmount();

    authFetchMock.mockResolvedValueOnce(json({ inviteMessage: null }));
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    const download = screen.getByRole("button", { name: "Download guests CSV" });
    expect(download.textContent).toBe("Download guests CSV");
    expect(download.querySelector("svg")).not.toBeNull();
    expect(screen.getAllByRole("button", { name: /^Download/i })).toEqual([download]);
  });

  it("offers an owner no CSV download while the wedding has no households", async () => {
    authFetchMock
      .mockResolvedValueOnce(json([]))
      .mockResolvedValueOnce(json(EVENTS))
      .mockResolvedValueOnce(json({ inviteMessage: null }));
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("No guests yet")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /^Download/i })).toBeNull();
  });

  it("shows no unsubscribed line on the sample rows held while the list loads", async () => {
    authFetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    const { container } = render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(container.textContent).toContain("Chiamaka"));
    expect(container.textContent).not.toMatch(/unsubscribed/);
  });

  it("uses the host's custom message as the first line when one is set", async () => {
    withClipboard();
    primeLoad("Come celebrate with us in Goa!");
    authFetchMock.mockResolvedValueOnce(json({ familyId: "fam_a", codeSharedAt: 1 }));

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /Copy message/i })[0]!);

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0]![0];
    expect(copied).toBe(
      "Come celebrate with us in Goa!\n" +
        "https://guests.test/cire/invite?slug=nadia-sam-abc123\n" +
        "Your invitation code: SHARMA-WIDGET-AB3K9-X7QPM",
    );
  });

  it("holds Copy until the custom message has loaded when the rows come from the cache", async () => {
    withClipboard();
    await mountAndLeave();
    __resetInviteCache();
    let answerInvite: (res: Response) => void = () => {};
    authFetchMock.mockImplementation((url: string) =>
      url.endsWith("/invite")
        ? new Promise<Response>((resolve) => {
            answerInvite = resolve;
          })
        : Promise.resolve(json({ familyId: "fam_a", codeSharedAt: 1 })),
    );

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));

    const copy = () => screen.getAllByRole("button", { name: /Copy message/i })[0]!;
    expect((copy() as HTMLButtonElement).disabled).toBe(true);

    answerInvite(json({ inviteMessage: "Come celebrate with us in Goa!" }));
    await waitFor(() => expect((copy() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(copy());

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0].split("\n")[0]).toBe("Come celebrate with us in Goa!");
  });

  it("frees Copy with the default line when the custom message cannot be read", async () => {
    withClipboard();
    await mountAndLeave();
    __resetInviteCache();
    authFetchMock.mockImplementation((url: string) =>
      Promise.resolve(url.endsWith("/invite") ? json({}, 500) : json({})),
    );

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));

    const copy = () => screen.getAllByRole("button", { name: /Copy message/i })[0]!;
    await waitFor(() => expect((copy() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(copy());
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toContain("You're invited to Nadia & Sam!");
    expect(inviteAccessor("wed_a")()).toBeNull();
  });

  it("sends a signed-out organiser to sign in from the invite read", async () => {
    await mountAndLeave();
    __resetInviteCache();
    authFetchMock.mockImplementation((url: string) =>
      Promise.resolve(url.endsWith("/invite") ? json({ error: "unauthorised" }, 401) : json({})),
    );

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(inviteAccessor("wed_a")()).toBeNull();
  });

  it("shows the invite-message links it is given under the introduction", async () => {
    primeLoad();

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
        inviteMessageLinks={<p data-testid="invite-message-links" />}
      />
    ));

    expect(screen.getAllByTestId("invite-message-links")).toHaveLength(1);
  });

  it("downloads the guest-roster CSV when its export button is clicked", async () => {
    primeLoad();
    const csv = "Family Code,Family Name\r\nSHARMA-WIDGET-AB3K9-X7QPM,Sharma";
    authFetchMock.mockResolvedValueOnce(
      new Response(csv, { status: 200, headers: { "Content-Type": "text/csv" } }),
    );

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Download guests/i }));

    await waitFor(() =>
      expect(
        authFetchMock.mock.calls.some(
          (c) => String(c[0]) === "https://api.test/api/organiser/weddings/wed_a/guests.csv",
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(downloadBlobMock).toHaveBeenCalledTimes(1));
    expect(downloadBlobMock.mock.calls[0]![0]).toBe("cire-guests-nadia-sam-abc123.csv");
    expect(downloadBlobMock.mock.calls[0]![1]).toBeInstanceOf(Blob);
  });

  it("surfaces an error toast when an export fails (no download)", async () => {
    primeLoad();
    authFetchMock.mockResolvedValueOnce(new Response("nope", { status: 500 }));

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Download guests/i }));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0]![0]).toContain("Guest list export failed");
    expect(downloadBlobMock).not.toHaveBeenCalled();
  });

  it("shows a Sent indicator for an already-shared family", async () => {
    withClipboard();
    primeLoad();
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Jones")).toBeTruthy());
    expect(screen.getByText("Sent")).toBeTruthy();
    expect(screen.queryByText("Opened")).toBeNull();
  });

  it("shows no status badge for a family that is neither shared nor opened", async () => {
    withClipboard();
    primeLoad();
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    expect(screen.queryByText("Opened")).toBeNull();
  });

  it("does not call an invite opened when the answer leaves its time out", async () => {
    authFetchMock
      .mockResolvedValueOnce(json([GUESTS[0], { ...GUESTS[1], firstOpenedAt: undefined }]))
      .mockResolvedValueOnce(json(EVENTS))
      .mockResolvedValueOnce(json({ inviteMessage: null }));
    render(() => <GuestTable weddingId="wed_a" weddingName="N & S" weddingSlug="n-s" canManage />);
    expect(await screen.findByText("Sent")).toBeTruthy();
    expect(screen.queryByText("Opened")).toBeNull();
  });

  it("shows an Opened badge (precedence over Sent) when a guest has opened the invite", async () => {
    withClipboard();
    const opened = [GUESTS[0], { ...GUESTS[1], firstOpenedAt: 1_700_000_500_000 }];
    authFetchMock
      .mockResolvedValueOnce(json(opened))
      .mockResolvedValueOnce(json(EVENTS))
      .mockResolvedValueOnce(json({ inviteMessage: null }));
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Jones")).toBeTruthy());

    expect(screen.getByText("Opened")).toBeTruthy();
    expect(screen.queryByText("Sent")).toBeNull();
    expect(screen.getByText("Opened").closest("button")!.dataset.tip).toMatch(/on 15 Nov 2023$/);
  });

  it("surfaces a manual-copy toast when the clipboard is unavailable", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    primeLoad();
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /Copy message/i })[0]!);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("deactivates a family after confirm and mutes the row", async () => {
    primeLoad();
    authFetchMock.mockResolvedValueOnce(
      json({ familyId: "fam_a", deactivatedAt: 1_700_000_900_000 }),
    );
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    const deactivateBtn = screen.getAllByRole("button", { name: /^Deactivate$/i })[0]!;
    fireEvent.click(deactivateBtn);
    const confirmBtn = await screen.findByRole("button", { name: /^Confirm$/i });
    fireEvent.click(confirmBtn);

    await waitFor(() =>
      expect(
        authFetchMock.mock.calls.some(
          (c) =>
            String(c[0]) ===
              "https://api.test/api/organiser/weddings/wed_a/families/fam_a/deactivate" &&
            (c[1] as RequestInit | undefined)?.method === "POST",
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(screen.getByText(/Deactivated — code disabled/i)).toBeTruthy());
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("reopens a deactivated family muted from the cache, and drops the households list", async () => {
    await ensureHouseholdsLoaded("wed_a", async () => []);
    primeLoad();
    authFetchMock.mockResolvedValueOnce(
      json({ familyId: "fam_a", deactivatedAt: 1_700_000_900_000 }),
    );
    const table = () => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    );
    const first = render(table);
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: /^Deactivate$/i })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: /^Confirm$/i }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(hasCachedHouseholds("wed_a")).toBe(false);
    first.unmount();
    authFetchMock.mockClear();

    render(table);
    await waitFor(() => expect(screen.getByText(/Deactivated — code disabled/i)).toBeTruthy());
    expect(authFetchMock.mock.calls.some(([url]) => String(url).endsWith("/guests"))).toBe(false);
  });

  it("reactivates an already-deactivated family directly (no confirm)", async () => {
    const deactivated = [{ ...GUESTS[0], deactivatedAt: 1_700_000_900_000 }, GUESTS[1]];
    authFetchMock
      .mockResolvedValueOnce(json(deactivated))
      .mockResolvedValueOnce(json(EVENTS))
      .mockResolvedValueOnce(json({ inviteMessage: null }))
      .mockResolvedValueOnce(json({ familyId: "fam_a", deactivatedAt: null }));

    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    expect(screen.getByText(/Deactivated — code disabled/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Reactivate$/i }));

    await waitFor(() =>
      expect(
        authFetchMock.mock.calls.some(
          (c) =>
            String(c[0]) ===
              "https://api.test/api/organiser/weddings/wed_a/families/fam_a/reactivate" &&
            (c[1] as RequestInit | undefined)?.method === "POST",
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(screen.queryByText(/Deactivated — code disabled/i)).toBeNull());
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("surfaces an inline error when deactivation fails", async () => {
    primeLoad();
    authFetchMock.mockResolvedValueOnce(json({ error: "boom" }, 500));
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /^Deactivate$/i })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: /^Confirm$/i }));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(screen.queryByText(/Deactivated — code disabled/i)).toBeNull();
  });

  describe("a co-host's household actions", () => {
    function primeMixed() {
      const mixed = [GUESTS[0], { ...GUESTS[1], deactivatedAt: 1_700_000_900_000 }];
      authFetchMock
        .mockResolvedValueOnce(json(mixed))
        .mockResolvedValueOnce(json(EVENTS))
        .mockResolvedValueOnce(json({ inviteMessage: null }));
    }

    it("offers no Deactivate or Reactivate on the wide bar", async () => {
      primeMixed();
      render(() => (
        <GuestTable
          weddingId="wed_a"
          canManage={false}
          canEdit
          weddingName="Nadia & Sam"
          weddingSlug="nadia-sam-abc123"
        />
      ));
      await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
      expect(screen.getByText(/Deactivated — code disabled/i)).toBeTruthy();
      expect(screen.getAllByRole("button", { name: "Copy message" })).toHaveLength(2);
      expect(screen.queryByRole("button", { name: /^deactivat(e|ing…)$/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /^reactivat(e|ing…)$/i })).toBeNull();
    });
  });

  it("filters the list to a household matching the search text", async () => {
    primeLoad();
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    expect(screen.getByText("Jones")).toBeTruthy();

    fireEvent.input(screen.getByLabelText("Search guests"), { target: { value: "Jones" } });

    await waitFor(() => expect(screen.queryByText("Sharma")).toBeNull());
    expect(screen.getByText("Jones")).toBeTruthy();
  });

  it("filters by a member's name even when the household name doesn't match", async () => {
    primeLoad();
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    fireEvent.input(screen.getByLabelText("Search guests"), { target: { value: "ada" } });

    await waitFor(() => expect(screen.queryByText("Jones")).toBeNull());
    expect(screen.getByText("Sharma")).toBeTruthy();
    expect(screen.getByText("Ada Sharma")).toBeTruthy();
  });

  it("shows only the matching member of a household, not the whole roster", async () => {
    const multiMember = [
      GUESTS[0],
      { ...GUESTS[0], firstName: "Zoe", lastName: "Sharma" },
      GUESTS[1],
    ];
    authFetchMock
      .mockResolvedValueOnce(json(multiMember))
      .mockResolvedValueOnce(json(EVENTS))
      .mockResolvedValueOnce(json({ inviteMessage: null }));
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Zoe Sharma")).toBeTruthy());

    fireEvent.input(screen.getByLabelText("Search guests"), { target: { value: "ada" } });

    await waitFor(() => expect(screen.queryByText("Zoe Sharma")).toBeNull());
    expect(screen.getByText("Sharma")).toBeTruthy();
    expect(screen.getByText("Ada Sharma")).toBeTruthy();
  });

  it("restores the full roster when the search box is cleared", async () => {
    primeLoad();
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    const searchBox = screen.getByLabelText("Search guests");
    fireEvent.input(searchBox, { target: { value: "Jones" } });
    await waitFor(() => expect(screen.queryByText("Sharma")).toBeNull());

    fireEvent.input(searchBox, { target: { value: "   " } });

    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
    expect(screen.getByText("Jones")).toBeTruthy();
  });

  it("filters by a family code substring", async () => {
    primeLoad();
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    fireEvent.input(screen.getByLabelText("Search guests"), { target: { value: "77q2" } });

    await waitFor(() => expect(screen.queryByText("Sharma")).toBeNull());
    expect(screen.getByText("Jones")).toBeTruthy();
  });

  it("shows a no-matches message when nothing in the roster matches", async () => {
    primeLoad();
    render(() => (
      <GuestTable
        weddingId="wed_a"
        canManage
        weddingName="Nadia & Sam"
        weddingSlug="nadia-sam-abc123"
      />
    ));
    await waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());

    fireEvent.input(screen.getByLabelText("Search guests"), { target: { value: "zzzznotfound" } });

    await waitFor(() => expect(screen.getByText(/No guests match/i)).toBeTruthy());
    expect(screen.queryByText("Sharma")).toBeNull();
    expect(screen.queryByText("Jones")).toBeNull();
  });
});
