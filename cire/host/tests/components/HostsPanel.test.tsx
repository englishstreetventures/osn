// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * HostsPanel lists a wedding's co-hosts and (for owners) adds one by OSN handle
 * or removes one. The OSN auth + api helpers + toasts are stubbed; this asserts
 * the wiring — the requests it sends, the optimistic list updates, the
 * owner-vs-co-host affordances, and the add error branches (404 / 409 / 503).
 */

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

// The purchase dialog prices and checks out on its own, and has its own tests;
// here it only has to open, selling the tier the panel names.
vi.mock("../../src/components/UpgradeDialog", () => ({
  default: (props: { tier: string; module: string; onClose: () => void }) => (
    <dialog open aria-label="Upgrade">
      Upgrade dialog for {props.tier} from {props.module}
      <button type="button" onClick={() => props.onClose()}>
        Close upgrade
      </button>
    </dialog>
  ),
}));

// The tap each outcome gives is pinned where a test names it; nothing buzzes.
const { haptic } = vi.hoisted(() => ({ haptic: vi.fn() }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic }));

import { createSignal, flush } from "solid-js";

import HostsPanel from "../../src/components/HostsPanel";
import {
  __resetHostsCache,
  ensureHostsLoaded,
  freshHostsPanel,
  hasCachedHosts,
  hostsAccessor,
  invalidateHosts,
} from "../../src/lib/hosts-store";
import { MembersChangedContext } from "../../src/lib/members-changed";
import {
  __resetTasksCache,
  ensureTasksLoaded,
  hasCachedTasks,
  type TaskRow,
} from "../../src/lib/tasks-store";
import { chipLook } from "../test-support/chip-look";
import {
  activeProfileIdMock,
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

/** The add-host input: a combobox (`role="combobox"`) now it has autocomplete.
 *  Found by its accessible name rather than by role alone — a co-host row's
 *  role dropdown is a native `<select>`, which is a combobox too, so a bare
 *  role query matches several the moment the list has anyone in it. */
function handleInput() {
  return screen.getByRole("combobox", { name: /OSN handle/i });
}

function typeHandle(value: string) {
  fireEvent.input(handleInput(), { target: { value } });
}

/** A co-host row's role dropdown, by the person it belongs to. */
function roleSelect(name: string) {
  return screen.getByRole("combobox", { name: new RegExp(`Role for ${name}`, "i") });
}

describe("HostsPanel", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    haptic.mockReset();
  });

  it("loads and lists existing hosts", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", role: "host", createdAt: 1 }] }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
    // The GET request hit the hosts endpoint.
    expect(String(authFetchMock.mock.calls[0]![0])).toBe(
      "https://api.test/api/organiser/weddings/wed_a/hosts",
    );
  });

  it("shows a fixed @ ahead of the add-host box and strips one a paste drops into the value", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    // The "@" is decoration next to the box, not part of its value — and
    // typing (or pasting) a leading "@" into the box doesn't double it up.
    expect(screen.getByText("@")).toBeTruthy();
    typeHandle("@bob");
    expect((handleInput() as HTMLInputElement).value).toBe("bob");
  });

  it("lists owners as seats, ahead of everyone else, each badged Owner", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        hosts: [
          { osnProfileId: "usr_bob", handle: "bob", role: "editor", createdAt: 1 },
          { osnProfileId: "usr_alice", handle: "alice", role: "owner", createdAt: 2 },
        ],
      }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy());
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[0]!).getByText("@alice")).toBeTruthy();
    expect(within(rows[0]!).getByText("Owner")).toBeTruthy();
    expect(within(rows[1]!).getByText("@bob")).toBeTruthy();
  });

  it("fills the owner's role badge, outlines every other, and explains each one", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        hosts: [
          { osnProfileId: "usr_bob", handle: "bob", role: "editor", createdAt: 1 },
          { osnProfileId: "usr_alice", handle: "alice", role: "owner", createdAt: 2 },
        ],
      }),
    );
    // A viewer, so no row has a role select whose options repeat the words.
    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy());
    const rows = screen.getAllByRole("listitem");
    const owner = within(rows[0]!).getByText("Owner");
    const editor = within(rows[1]!).getByText("Editor");

    // Both in the accent; the fill is what sets the owner apart.
    expect(chipLook(owner)).toEqual({ tone: "accent", variant: "filled", treatment: "caps" });
    expect(chipLook(editor)).toEqual({ tone: "accent", variant: "outline", treatment: "caps" });

    // The role's explanation: the shell's tip panel reads `data-tip`, and a
    // screen reader hears the hidden copy beside the word.
    const explanation = (badge: HTMLElement) => {
      const tip = badge.closest<HTMLElement>("[data-tip]");
      return { tip: tip?.dataset.tip, read: tip?.querySelector(".sr-only")?.textContent };
    };
    const ownerSummary =
      "Runs the wedding, as an equal of any other owner: who helps, claim codes, settings, billing, downloads, and deleting it.";
    expect(explanation(owner)).toEqual({ tip: ownerSummary, read: ownerSummary });
    const editorSummary = "Can change guests, events and the invite.";
    expect(explanation(editor)).toEqual({ tip: editorSummary, read: editorSummary });
  });

  it("falls back to an owner's profile id when the handle can't be resolved", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_alice", role: "owner", createdAt: 1 }] }),
    );
    // A viewer, so the badge is the only thing on the row naming the role.
    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(screen.getByText("usr_alice")).toBeTruthy());
    expect(within(screen.getByRole("listitem")).getByText("Owner")).toBeTruthy();
    // Owners only: nobody else is helping yet.
    expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy();
  });

  it("offers an owner the role and remove controls on another owner's row", async () => {
    activeProfileIdMock.mockImplementation(() => "usr_alice");
    authFetchMock.mockResolvedValueOnce(
      json({
        hosts: [
          { osnProfileId: "usr_alice", handle: "alice", role: "owner", createdAt: 1 },
          { osnProfileId: "usr_ben", handle: "ben", role: "owner", createdAt: 2 },
        ],
      }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@ben")).toBeTruthy());
    expect((roleSelect("@ben") as HTMLSelectElement).value).toBe("owner");
    expect(screen.getByRole("button", { name: "Remove @ben" })).toBeTruthy();
  });

  it("marks the caller's own seat, offering a step down but no remove", async () => {
    activeProfileIdMock.mockImplementation(() => "usr_alice");
    authFetchMock.mockResolvedValueOnce(
      json({
        hosts: [
          { osnProfileId: "usr_alice", handle: "alice", role: "owner", createdAt: 1 },
          { osnProfileId: "usr_ben", handle: "ben", role: "owner", createdAt: 2 },
        ],
      }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy());
    const own = screen.getAllByRole("listitem")[0]!;
    expect(within(own).getByText("you")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Your role on this wedding/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove @alice" })).toBeNull();
  });

  it("asks before an owner steps down, then hands the new role up on yes, with no reload", async () => {
    activeProfileIdMock.mockImplementation(() => "usr_alice");
    authFetchMock.mockResolvedValueOnce(
      json({
        hosts: [
          { osnProfileId: "usr_alice", handle: "alice", role: "owner", createdAt: 1 },
          { osnProfileId: "usr_ben", handle: "ben", role: "owner", createdAt: 2 },
        ],
      }),
    );
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_alice", role: "editor", createdAt: 1 } }),
    );
    const onOwnRoleChanged = vi.fn();
    render(() => (
      <HostsPanel weddingId="wed_a" callerRole="owner" onOwnRoleChanged={onOwnRoleChanged} />
    ));
    await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy());

    const own = screen.getByRole("combobox", { name: /Your role on this wedding/i });
    fireEvent.change(own, { target: { value: "editor" } });
    // Stepping down is asked about even though it takes something away: it is
    // the caller's own owner surface, and only another owner can give it back.
    expect(screen.getByText(/Step down to editor\?/i)).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Yes, step down/i }));
    await waitFor(() => expect(onOwnRoleChanged).toHaveBeenCalledWith("editor"));
    expect(onOwnRoleChanged).toHaveBeenCalledTimes(1);
    // Two requests in all: the list and the role change. Nothing reloads.
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts/usr_alice/role");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ role: "editor" });
  });

  it("says why when the API keeps the last owner (409 last_owner)", async () => {
    activeProfileIdMock.mockImplementation(() => "usr_alice");
    authFetchMock.mockResolvedValueOnce(
      json({
        hosts: [{ osnProfileId: "usr_alice", handle: "alice", role: "owner", createdAt: 1 }],
      }),
    );
    authFetchMock.mockResolvedValueOnce(json({ error: "last_owner" }, 409));
    const onOwnRoleChanged = vi.fn();
    render(() => (
      <HostsPanel weddingId="wed_a" callerRole="owner" onOwnRoleChanged={onOwnRoleChanged} />
    ));
    await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy());

    fireEvent.change(screen.getByRole("combobox", { name: /Your role on this wedding/i }), {
      target: { value: "viewer" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Yes, step down/i }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/at least one owner/i)),
    );
    expect(onOwnRoleChanged).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("combobox", { name: /Your role on this wedding/i }) as HTMLSelectElement)
        .value,
    ).toBe("owner");
  });

  it("asks before making someone an owner", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "editor", createdAt: 1 }] }),
    );
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_bob", role: "owner", createdAt: 1 } }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    fireEvent.change(roleSelect("@bob"), { target: { value: "owner" } });
    expect(screen.getByText(/Make @bob an owner\?/i)).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Yes, make them owner/i }));
    await waitFor(() => expect((roleSelect("@bob") as HTMLSelectElement).value).toBe("owner"));
    expect(JSON.parse(String((authFetchMock.mock.calls[1]![1] as RequestInit).body))).toEqual({
      role: "owner",
    });
  });

  it("says why an add was refused when the wedding is full (409 host_cap_reached)", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(json({ error: "host_cap_reached" }, 409));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("bob");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() =>
      expect(screen.getByText(/as many hosts as it can hold, owners included/i)).toBeTruthy(),
    );
  });

  it("says why removing an owner was refused (409 last_owner)", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_ben", handle: "ben", role: "owner", createdAt: 1 }] }),
    );
    authFetchMock.mockResolvedValueOnce(json({ error: "last_owner" }, 409));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@ben")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Remove @ben" }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/at least one owner/i)),
    );
    expect(screen.getByText("@ben")).toBeTruthy();
  });

  it("says why removing the payout account's holder was refused, and marks their seat (409 holds_payout_account)", async () => {
    // A page read before Ben connected the wedding's Stripe account.
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_ben", handle: "ben", role: "owner", createdAt: 1 }] }),
    );
    authFetchMock.mockResolvedValueOnce(json({ error: "holds_payout_account" }, 409));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@ben")).toBeTruthy());
    expect(screen.queryByTestId("payout-holder-note")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove @ben" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(String(toastError.mock.calls[0]![0])).toMatch(
      /^@ben connected the Stripe account money gifts are paid into\. Before @ben can leave or stop being an owner/,
    );
    const note = await screen.findByTestId("payout-holder-note");
    expect(note.textContent).toBe(String(toastError.mock.calls[0]![0]));
    const remove = screen.getByRole("button", { name: "Remove @ben" });
    expect(remove.getAttribute("aria-describedby")).toBe(note.id);
    expect(roleSelect("@ben").getAttribute("aria-describedby")).toBe(note.id);
    expect(screen.getByText("@ben")).toBeTruthy();
  });

  // The mark comes from the list's read and can be stale: each control still
  // sends, and the API's refusal, not the mark, decides.
  it("still removes a seat marked as the payout account's holder when the API agrees", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        hosts: [
          {
            osnProfileId: "usr_ben",
            handle: "ben",
            role: "owner",
            createdAt: 1,
            payoutHolder: true,
          },
        ],
      }),
    );
    authFetchMock.mockResolvedValueOnce(json({ removed: true }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await screen.findByTestId("payout-holder-note");

    fireEvent.click(screen.getByRole("button", { name: "Remove @ben" }));
    await waitFor(() => expect(screen.queryByText("@ben")).toBeNull());
    const [url, init] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts/usr_ben");
    expect((init as RequestInit).method).toBe("DELETE");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("still moves a seat marked as the payout account's holder below owner when the API agrees", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        hosts: [
          {
            osnProfileId: "usr_ben",
            handle: "ben",
            role: "owner",
            createdAt: 1,
            payoutHolder: true,
          },
        ],
      }),
    );
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_ben", role: "viewer", createdAt: 1 } }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await screen.findByTestId("payout-holder-note");

    // Owner to viewer asks nothing first, so the write goes straight out.
    fireEvent.change(roleSelect("@ben"), { target: { value: "viewer" } });
    await waitFor(() => expect((roleSelect("@ben") as HTMLSelectElement).value).toBe("viewer"));
    const [url, init] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts/usr_ben/role");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ role: "viewer" });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says why moving the payout account's holder below owner was refused, and marks their seat", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_ben", handle: "ben", role: "owner", createdAt: 1 }] }),
    );
    authFetchMock.mockResolvedValueOnce(json({ error: "holds_payout_account" }, 409));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@ben")).toBeTruthy());
    // Owner to viewer asks nothing first, so the write goes straight out.
    fireEvent.change(roleSelect("@ben"), { target: { value: "viewer" } });
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(String(toastError.mock.calls[0]![0])).toMatch(/^@ben connected the Stripe account/);
    const note = await screen.findByTestId("payout-holder-note");
    const select = roleSelect("@ben") as HTMLSelectElement;
    expect(select.value).toBe("owner");
    expect(select.getAttribute("aria-describedby")).toBe(note.id);
  });

  it("explains every role, the owner's included, to an owner adding someone", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());
    const forOwner = screen.getByRole("group", { name: /What a co-host can do/i });
    for (const label of ["Owner", "Editor", "Viewer", "Helper"]) {
      expect(within(forOwner).getByText(label)).toBeTruthy();
    }
  });

  it("adds a host by handle and appends it to the list", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] })); // initial load
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_bob", handle: "bob", role: "host", createdAt: 2 } }, 201),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("@bob");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));

    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
    const [url, init] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts");
    expect((init as RequestInit).method).toBe("POST");
    // Everyone joins as a viewer. The role is chosen afterwards, on their row.
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      handle: "@bob",
      role: "viewer",
    });
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("offers no role picker in the add form — a seat starts at viewer", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] })); // initial load
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    // Nothing in the form sets a role: choosing one before the person exists is
    // what this replaced. What the form carries instead is the explainers.
    expect(screen.queryAllByRole("radio")).toEqual([]);
    expect(screen.getByRole("group", { name: /What a co-host can do/i })).toBeTruthy();
  });

  it("puts the role explainers ahead of the handle input", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    const explainers = screen.getByRole("group", { name: /What a co-host can do/i });
    // Reading order, not styling: the decision the explainers inform is made
    // before the box that names a person, so they precede it in the document.
    expect(explainers.compareDocumentPosition(handleInput())).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    for (const role of ["Editor", "Viewer", "Helper"]) {
      expect(within(explainers).getByText(role)).toBeTruthy();
    }
  });

  it("changes a host's role from the row's dropdown (PUT …/role)", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "editor", createdAt: 1 }] }),
    );
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_bob", role: "viewer", createdAt: 1 } }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    // A demotion goes straight through — nothing is being handed over.
    fireEvent.change(roleSelect("@bob"), { target: { value: "viewer" } });

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const [url, init] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts/usr_bob/role");
    expect((init as RequestInit).method).toBe("PUT");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ role: "viewer" });
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    // The dropdown now reads as what the seat became.
    expect((roleSelect("@bob") as HTMLSelectElement).value).toBe("viewer");
  });

  it("asks before promoting someone to editor, and sends nothing until it is answered", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "viewer", createdAt: 1 }] }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    fireEvent.change(roleSelect("@bob"), { target: { value: "editor" } });

    // The dialog is up and the request is not: editor is the widest a seat can
    // be given, so it is the one grant that stops to ask.
    expect(screen.getByText(/Make @bob an editor\?/i)).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the promotion once it is confirmed", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "viewer", createdAt: 1 }] }),
    );
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_bob", role: "editor", createdAt: 1 } }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    fireEvent.change(roleSelect("@bob"), { target: { value: "editor" } });
    fireEvent.click(screen.getByRole("button", { name: /Yes, make them editor/i }));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const [url, init] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts/usr_bob/role");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ role: "editor" });
    await waitFor(() => expect((roleSelect("@bob") as HTMLSelectElement).value).toBe("editor"));
  });

  it("sends nothing and puts the dropdown back when the confirmation is dismissed", async () => {
    // The select changed in the DOM the moment the option was picked, so a
    // dismissal that only closed the dialog would leave it showing a role
    // nobody granted.
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "viewer", createdAt: 1 }] }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    fireEvent.change(roleSelect("@bob"), { target: { value: "editor" } });
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));

    expect(authFetchMock).toHaveBeenCalledTimes(1);
    expect((roleSelect("@bob") as HTMLSelectElement).value).toBe("viewer");
  });

  it("does not ask when the change takes something away", async () => {
    // A demotion is reversible by the same person in the same place, so a
    // prompt on it is a prompt that teaches people to click through prompts.
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "editor", createdAt: 1 }] }),
    );
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_bob", role: "helper", createdAt: 1 } }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    fireEvent.change(roleSelect("@bob"), { target: { value: "helper" } });

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String((authFetchMock.mock.calls[1]![1] as RequestInit).body))).toEqual({
      role: "helper",
    });
  });

  it("shows a helper seat as a helper, and offers every role on the row to an owner", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "helper", createdAt: 1 }] }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    expect((roleSelect("@bob") as HTMLSelectElement).value).toBe("helper");
    const options = within(roleSelect("@bob")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Owner", "Editor", "Viewer", "Helper"]);
  });

  it("names the helper role as needing Gold below Gold, and keeps offering it", async () => {
    const hosts = [{ osnProfileId: "usr_bob", handle: "bob", role: "viewer", createdAt: 1 }];
    authFetchMock.mockResolvedValueOnce(json({ hosts }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" tier="ivory" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    const options = within(roleSelect("@bob")).getAllByRole("option") as HTMLOptionElement[];
    expect(options.map((o) => o.textContent)).toEqual([
      "Owner",
      "Editor",
      "Viewer",
      "Helper (needs Gold)",
    ]);
    expect(options.at(-1)?.value).toBe("helper");
    // The explainer says why, beside the role.
    const explainers = screen.getByRole("group", { name: /What a co-host can do/i });
    expect(within(explainers).getByText("Helper (needs Gold)")).toBeTruthy();
    expect(explainers.textContent).toContain("The run sheet comes with Gold.");
    // Said once, of the helper alone.
    expect(explainers.textContent?.split("The run sheet comes with Gold.")).toHaveLength(2);
    expect(
      within(explainers).getByText("Helper (needs Gold)").nextElementSibling?.textContent,
    ).toMatch(/The run sheet comes with Gold\.$/);
  });

  it.each(["gold", "crimson", undefined] as const)(
    "names the helper role plainly on %s",
    async (tier) => {
      const hosts = [{ osnProfileId: "usr_bob", handle: "bob", role: "viewer", createdAt: 1 }];
      authFetchMock.mockResolvedValueOnce(json({ hosts }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" tier={tier} />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      const options = within(roleSelect("@bob")).getAllByRole("option");
      expect(options.at(-1)?.textContent).toBe("Helper");
      expect(document.body.textContent).not.toContain("needs Gold");
    },
  );

  it("shows a role it does not recognise as the narrowest seat", async () => {
    // Including the API's legacy `host`, which no response should carry. The
    // row reads as the least a seat can be rather than being guessed upward.
    // Rendered for a non-owner so the badge is the only thing naming the role.
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "planner", createdAt: 1 }] }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    expect(within(screen.getByRole("listitem")).getByText("Helper")).toBeTruthy();
  });

  it("gives an EDITOR neither the add form nor the role + remove controls", async () => {
    // Host management is owner-only, as every one of its routes is
    // `weddingOwner()`: offering any of these controls to an editor would only
    // produce a 403.
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "editor", createdAt: 1 }] }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="editor" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /Add host/i })).toBeNull();
    expect(screen.queryByRole("combobox", { name: /Role for @bob/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/i })).toBeNull();
    // The role badge still shows — the read stays, only the write is withheld.
    expect(within(screen.getByRole("listitem")).getByText("Editor")).toBeTruthy();
    expect(screen.getByText(/an owner's call/i)).toBeTruthy();
  });

  it("says only an owner can add when the API refuses the add (403)", async () => {
    // The caller stopped being an owner after the panel loaded.
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(json({ error: "forbidden" }, 403));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("carol");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() => expect(screen.getByText(/Only an owner can add someone/i)).toBeTruthy());
  });

  it("shows a not-found message when the handle resolves to nobody (404)", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(json({ error: "No OSN account with that handle" }, 404));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("ghost");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() => expect(screen.getByText(/No OSN account found for @ghost/i)).toBeTruthy());
  });

  it("shows an already-a-host message on 409", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(json({ error: "already_host" }, 409));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("bob");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() => expect(screen.getByText(/already a host/i)).toBeTruthy());
  });

  it("explains when adding hosts is unavailable (503)", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(json({ error: "Adding hosts is not available" }, 503));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("bob");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() =>
      expect(screen.getByText(/isn't available on this deployment/i)).toBeTruthy(),
    );
  });

  it("does not call the API when the handle is blank", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("   ");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() => expect(screen.getByText(/Enter an OSN handle/i)).toBeTruthy());
    // Only the initial load happened.
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("removes a host on click", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", role: "host", createdAt: 1 }] }),
    );
    authFetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ removed: true }), { status: 200 }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Remove/i }));
    await waitFor(() => expect(screen.queryByText("usr_bob")).toBeNull());
    const [url, init] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts/usr_bob");
    expect((init as RequestInit).method).toBe("DELETE");
  });

  describe("the checklist's caches", () => {
    const task = (assigneeHostIds: string[]): TaskRow => ({
      id: "tsk_1",
      weddingId: "wed_a",
      title: "Carry the rings",
      notes: null,
      timeframeBucket: "day_of",
      dueAt: null,
      status: "open",
      sortOrder: 0,
      createdAt: 1,
      completedAt: null,
      assigneeHostIds,
    });
    const BOB = {
      hostId: "whost_bob",
      osnProfileId: "usr_bob",
      handle: "bob",
      displayName: "Bob Ray",
      avatarUrl: "https://photos.example/bob.jpg",
      role: "helper",
      createdAt: 1,
    };
    const AMY = { hostId: "whost_amy", osnProfileId: "usr_amy", role: "owner", createdAt: 2 };

    beforeEach(() => {
      __resetTasksCache();
      __resetHostsCache();
    });

    it("hands the list it read to the checklist, which then asks for none of its own", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [BOB, AMY] }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      expect(hasCachedHosts("wed_a")).toBe(true);
      // In the API's order, as the checklist's own read would hold them.
      expect(hostsAccessor("wed_a")()).toEqual([
        {
          hostId: "whost_bob",
          osnProfileId: "usr_bob",
          handle: "bob",
          displayName: "Bob Ray",
          avatarUrl: "https://photos.example/bob.jpg",
          role: "helper",
        },
        { hostId: "whost_amy", osnProfileId: "usr_amy", role: "owner" },
      ]);
      let asked = false;
      await ensureHostsLoaded("wed_a", async () => {
        asked = true;
        return [];
      });
      expect(asked).toBe(false);
    });

    it("leaves the checklist's people alone when the list carries no seat ids", async () => {
      // An API older than the field: the checklist reads the seats itself.
      await ensureHostsLoaded("wed_a", async () => [
        { hostId: "whost_amy", osnProfileId: "usr_amy", role: "owner" },
      ]);
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [{ osnProfileId: "usr_bob", handle: "bob", role: "helper", createdAt: 1 }] }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      expect(hostsAccessor("wed_a")()?.map((s) => s.hostId)).toEqual(["whost_amy"]);
      expect(hasCachedHosts("wed_a")).toBe(true);
    });

    it("hands over a role it does not know as the narrowest one", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [{ ...BOB, role: "planner" }] }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      expect(hostsAccessor("wed_a")()?.map((s) => s.role)).toEqual(["helper"]);
    });

    it("marks the checklist's people stale after an add", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [AMY] }));
      authFetchMock.mockResolvedValueOnce(
        json(
          { host: { osnProfileId: "usr_bob", handle: "bob", role: "viewer", createdAt: 3 } },
          201,
        ),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("usr_amy")).toBeTruthy());
      expect(hasCachedHosts("wed_a")).toBe(true);

      typeHandle("@bob");
      fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      expect(hasCachedHosts("wed_a")).toBe(false);
    });

    it("marks the checklist's people stale after a role change", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [{ ...BOB, role: "editor" }] }));
      authFetchMock.mockResolvedValueOnce(
        json({ host: { osnProfileId: "usr_bob", role: "viewer", createdAt: 1 } }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      expect(hasCachedHosts("wed_a")).toBe(true);

      fireEvent.change(roleSelect("@bob"), { target: { value: "viewer" } });
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
      expect(hasCachedHosts("wed_a")).toBe(false);
    });

    it("marks the checklist stale after removing a seat one of its tasks names", async () => {
      // The server takes a removed seat off its tasks; a checklist cached
      // before the removal still names them until it is read again. Bob holds
      // one task of two, beside Amy.
      await ensureTasksLoaded("wed_a", async () => [
        task(["whost_amy", "whost_bob"]),
        { ...task([]), id: "tsk_2" },
      ]);
      authFetchMock.mockResolvedValueOnce(json({ hosts: [BOB] }));
      authFetchMock.mockResolvedValueOnce(json({ removed: true }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      expect(hasCachedTasks("wed_a")).toBe(true);

      fireEvent.click(screen.getByRole("button", { name: /Remove/i }));
      await waitFor(() => expect(screen.queryByText("@bob")).toBeNull());
      expect(hasCachedTasks("wed_a")).toBe(false);
      expect(hasCachedHosts("wed_a")).toBe(false);
    });

    it("leaves the checklist fresh after removing a seat none of its tasks names", async () => {
      await ensureTasksLoaded("wed_a", async () => [
        task(["whost_amy"]),
        { ...task([]), id: "tsk_2" },
      ]);
      authFetchMock.mockResolvedValueOnce(json({ hosts: [BOB, AMY] }));
      authFetchMock.mockResolvedValueOnce(json({ removed: true }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /Remove @bob/i }));
      await waitFor(() => expect(screen.queryByText("@bob")).toBeNull());
      expect(hasCachedTasks("wed_a")).toBe(true);
      expect(hasCachedHosts("wed_a")).toBe(false);
    });

    it("removes a seat while no checklist is cached", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [BOB] }));
      authFetchMock.mockResolvedValueOnce(json({ removed: true }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /Remove/i }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
      expect(screen.queryByText("@bob")).toBeNull();
      expect(toastError).not.toHaveBeenCalled();
    });

    it("marks the checklist stale after removing someone added in this visit, whose seat id it never saw", async () => {
      // The add answers without the seat id, so the panel cannot tell whether
      // a task names them.
      await ensureTasksLoaded("wed_a", async () => [task([])]);
      authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
      authFetchMock.mockResolvedValueOnce(
        json(
          { host: { osnProfileId: "usr_bob", handle: "bob", role: "viewer", createdAt: 3 } },
          201,
        ),
      );
      authFetchMock.mockResolvedValueOnce(json({ removed: true }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());
      typeHandle("@bob");
      fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      expect(hasCachedTasks("wed_a")).toBe(true);

      fireEvent.click(screen.getByRole("button", { name: /Remove/i }));
      await waitFor(() => expect(screen.queryByText("@bob")).toBeNull());
      expect(hasCachedTasks("wed_a")).toBe(false);
    });
  });

  describe("a helper's run-sheet scope", () => {
    const HELPER = {
      hostId: "whost_bob",
      osnProfileId: "usr_bob",
      handle: "bob",
      role: "helper",
      createdAt: 1,
      runSheetScope: "own",
    };
    /** A second helper, opened to the whole run sheet: what one row's write
     *  must leave alone. */
    const OTHER_HELPER = {
      hostId: "whost_cy",
      osnProfileId: "usr_cy",
      handle: "cy",
      role: "helper",
      createdAt: 2,
      runSheetScope: "full",
    };
    const scopePath = "https://api.test/api/organiser/weddings/wed_a/hosts/usr_bob/run-sheet-scope";

    /** A helper row's scope dropdown, by the person it belongs to. */
    function scopeSelect(name: string) {
      return screen.getByRole("combobox", {
        name: new RegExp(`What ${name} sees on the run sheet`, "i"),
      }) as HTMLSelectElement;
    }

    function pick(name: string, scope: string) {
      fireEvent.change(scopeSelect(name), { target: { value: scope } });
    }

    beforeEach(() => {
      __resetTasksCache();
      __resetHostsCache();
    });

    it("offers an owner the scope on a helper's row and on no other", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({
          hosts: [
            {
              hostId: "whost_amy",
              osnProfileId: "usr_amy",
              handle: "amy",
              role: "owner",
              createdAt: 0,
            },
            HELPER,
            {
              hostId: "whost_cy",
              osnProfileId: "usr_cy",
              handle: "cy",
              role: "editor",
              createdAt: 2,
            },
            {
              hostId: "whost_di",
              osnProfileId: "usr_di",
              handle: "di",
              role: "viewer",
              createdAt: 3,
            },
          ],
        }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      expect(scopeSelect("@bob").value).toBe("own");
      expect(
        within(scopeSelect("@bob"))
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["Their own tasks", "The whole run sheet"]);
      expect(screen.getAllByRole("combobox", { name: /sees on the run sheet/i })).toHaveLength(1);
      // Nor is the scope named anywhere else: it is not a setting of theirs.
      expect(screen.getAllByText(/Sees:/)).toHaveLength(1);
    });

    it("reads a helper row the API sent no scope for as their own tasks", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [{ ...HELPER, runSheetScope: undefined }] }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      expect(scopeSelect("@bob").value).toBe("own");
    });

    it("reads a helper row's unknown scope as their own tasks", async () => {
      // A word the portal does not know, and a value that is no word at all.
      for (const runSheetScope of ["most", ["full"]]) {
        authFetchMock.mockResolvedValueOnce(json({ hosts: [{ ...HELPER, runSheetScope }] }));
        render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
        await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
        expect(
          within(screen.getByRole("listitem")).getByText("Sees: their own tasks"),
        ).toBeTruthy();
        cleanup();
      }
    });

    it("shows an editor and a viewer what a helper sees, with nothing to change it", async () => {
      for (const callerRole of ["editor", "viewer"] as const) {
        authFetchMock.mockResolvedValueOnce(
          json({
            hosts: [
              { ...HELPER, runSheetScope: "full" },
              {
                hostId: "whost_cy",
                osnProfileId: "usr_cy",
                handle: "cy",
                role: "helper",
                createdAt: 2,
              },
              {
                hostId: "whost_di",
                osnProfileId: "usr_di",
                handle: "di",
                role: "viewer",
                createdAt: 3,
              },
            ],
          }),
        );
        render(() => <HostsPanel weddingId="wed_a" callerRole={callerRole} />);
        await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
        const [bob, cy, di] = screen.getAllByRole("listitem");
        expect(within(bob!).getByText("Sees: the whole run sheet")).toBeTruthy();
        expect(within(cy!).getByText("Sees: their own tasks")).toBeTruthy();
        expect(within(di!).queryByText(/Sees:/)).toBeNull();
        expect(screen.queryByRole("combobox", { name: /sees on the run sheet/i })).toBeNull();
        cleanup();
      }
    });

    it("narrows a helper's run sheet at once, without asking", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [{ ...HELPER, runSheetScope: "full" }, OTHER_HELPER] }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ host: { osnProfileId: "usr_bob", role: "helper", runSheetScope: "own" } }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      pick("@bob", "own");

      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      const [url, init] = authFetchMock.mock.calls[1]!;
      expect(String(url)).toBe(scopePath);
      expect((init as RequestInit).method).toBe("PUT");
      expect(new Headers((init as RequestInit).headers).get("Content-Type")).toBe(
        "application/json",
      );
      expect(JSON.parse(String((init as RequestInit).body))).toEqual({ scope: "own" });
      expect(screen.queryByRole("dialog")).toBeNull();
      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith("@bob now sees their own tasks."),
      );
      expect(haptic).toHaveBeenLastCalledWith("commit");
      expect(scopeSelect("@bob").value).toBe("own");
      // Only the row it was set on.
      expect(scopeSelect("@cy").value).toBe("full");
      // The panel's cached read holds the old scope, so the next opening reads.
      expect(freshHostsPanel("wed_a")).toBeNull();
    });

    it("asks before opening the whole run sheet, and sends nothing until it is answered", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [HELPER] }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      pick("@bob", "full");

      expect(screen.getByText(/Show @bob the whole run sheet\?/i)).toBeTruthy();
      // The thing being handed over is other people's names against their jobs.
      expect(screen.getByText(/who is doing each one/i)).toBeTruthy();
      expect(authFetchMock).toHaveBeenCalledTimes(1);
      // The select shows the pick while the question is open.
      expect(scopeSelect("@bob").value).toBe("full");
    });

    it("opens the whole run sheet once that is confirmed", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [HELPER] }));
      authFetchMock.mockResolvedValueOnce(
        json({ host: { osnProfileId: "usr_bob", role: "helper", runSheetScope: "full" } }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      pick("@bob", "full");
      fireEvent.click(screen.getByRole("button", { name: /Yes, show the whole run sheet/i }));

      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      const [url, init] = authFetchMock.mock.calls[1]!;
      expect(String(url)).toBe(scopePath);
      expect(JSON.parse(String((init as RequestInit).body))).toEqual({ scope: "full" });
      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith("@bob now sees the whole run sheet."),
      );
      expect(haptic).toHaveBeenLastCalledWith("commit");
      expect(scopeSelect("@bob").value).toBe("full");
      // Saying yes puts the question away.
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("sends nothing and puts the select back when the question is dismissed, by Cancel or Escape", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [HELPER] }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      pick("@bob", "full");
      fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));

      expect(authFetchMock).toHaveBeenCalledTimes(1);
      expect(scopeSelect("@bob").value).toBe("own");

      // Escape closes the dialog from the platform, which reports it as a close.
      pick("@bob", "full");
      screen
        .getByRole("dialog", { name: /Confirm showing the whole run sheet/i })
        .dispatchEvent(new Event("close"));

      await waitFor(() => expect(scopeSelect("@bob").value).toBe("own"));
      expect(authFetchMock).toHaveBeenCalledTimes(1);
    });

    it("puts the select back and says why when the seat is no longer a helper's (409)", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [{ ...HELPER, runSheetScope: "full" }] }));
      authFetchMock.mockResolvedValueOnce(json({ error: "not_a_helper" }, 409));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      pick("@bob", "own");

      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(String(toastError.mock.calls[0]![0])).toMatch(/aren't a helper any more/i);
      expect(haptic).toHaveBeenLastCalledWith("reject");
      expect(scopeSelect("@bob").value).toBe("full");
      expect(toastSuccess).not.toHaveBeenCalled();
    });

    it("puts the select back on any other refusal, with a plain retry", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [{ ...HELPER, runSheetScope: "full" }] }));
      authFetchMock.mockResolvedValueOnce(json({ error: "Could not change what they see" }, 500));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      pick("@bob", "own");

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Could not change what they see. Please try again.",
        ),
      );
      expect(haptic).toHaveBeenLastCalledWith("reject");
      expect(scopeSelect("@bob").value).toBe("full");
    });

    it("puts the select back when the request never reaches the API", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [{ ...HELPER, runSheetScope: "full" }] }));
      authFetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      pick("@bob", "own");

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Could not change what they see. Is the API running?",
        ),
      );
      expect(haptic).toHaveBeenLastCalledWith("reject");
      expect(scopeSelect("@bob").value).toBe("full");
    });

    it("holds the select busy, not disabled, while the write is in flight, and ignores a pick then", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [{ ...HELPER, runSheetScope: "full" }, OTHER_HELPER] }),
      );
      let answer: (res: Response) => void = () => {};
      authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      const select = scopeSelect("@bob");

      pick("@bob", "own");
      await waitFor(() => expect(select.getAttribute("aria-busy")).toBe("true"));
      // Disabled, it would drop the focus of an owner on the keyboard.
      expect(select.disabled).toBe(false);
      // Only the row being written is busy.
      expect(scopeSelect("@cy").hasAttribute("aria-busy")).toBe(false);

      // A second pick goes nowhere: no request, no question, and the select
      // stays on what is being written.
      pick("@bob", "full");
      expect(select.value).toBe("own");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(authFetchMock).toHaveBeenCalledTimes(2);

      answer(json({ host: { osnProfileId: "usr_bob", role: "helper", runSheetScope: "own" } }));
      await waitFor(() => expect(select.hasAttribute("aria-busy")).toBe(false));
      // The same select: the row was not rebuilt under it.
      expect(scopeSelect("@bob")).toBe(select);
      expect(select.value).toBe("own");
    });

    it("sends a signed-out organiser to sign in, and an expired session too", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [{ ...HELPER, runSheetScope: "full" }] }));
      authFetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
      authFetchMock.mockRejectedValueOnce(new Error("AuthExpiredError"));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      pick("@bob", "own");
      await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
      pick("@bob", "own");
      await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(2));
      expect(toastError).not.toHaveBeenCalled();
    });

    it("leaves the checklist's seats fresh: the checklist reads no scope", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [HELPER] }));
      authFetchMock.mockResolvedValueOnce(
        json({ host: { osnProfileId: "usr_bob", role: "helper", runSheetScope: "full" } }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      expect(hasCachedHosts("wed_a")).toBe(true);

      pick("@bob", "full");
      fireEvent.click(screen.getByRole("button", { name: /Yes, show the whole run sheet/i }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
      expect(hasCachedHosts("wed_a")).toBe(true);
    });

    it("shows the scope the role change answers with, not the one it guessed", async () => {
      // This list read @bob as a viewer; another owner has since made them a
      // helper and opened their run sheet. Picking helper here is helper to
      // helper on the server, which keeps the scope and says so.
      authFetchMock.mockResolvedValueOnce(
        json({
          hosts: [
            {
              hostId: "whost_bob",
              osnProfileId: "usr_bob",
              handle: "bob",
              role: "viewer",
              createdAt: 1,
            },
          ],
        }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({
          host: { osnProfileId: "usr_bob", role: "helper", createdAt: 1, runSheetScope: "full" },
        }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      fireEvent.change(roleSelect("@bob"), { target: { value: "helper" } });
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
      expect(scopeSelect("@bob").value).toBe("full");
    });

    it("lands a role change whose answer has no body, or names no seat, at their own tasks", async () => {
      const viewer = (handle: string, createdAt: number) => ({
        hostId: `whost_${handle}`,
        osnProfileId: `usr_${handle}`,
        handle,
        role: "viewer",
        createdAt,
      });
      authFetchMock.mockResolvedValueOnce(json({ hosts: [viewer("bob", 1), viewer("cy", 2)] }));
      authFetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
      authFetchMock.mockResolvedValueOnce(json({}));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      fireEvent.change(roleSelect("@bob"), { target: { value: "helper" } });
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
      fireEvent.change(roleSelect("@cy"), { target: { value: "helper" } });
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(2));

      expect(toastError).not.toHaveBeenCalled();
      expect(scopeSelect("@bob").value).toBe("own");
      expect(scopeSelect("@cy").value).toBe("own");
    });

    it("brings a helper opened to the whole run sheet back at their own tasks after a role change", async () => {
      // The API resets the scope on every role change but helper to helper.
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [{ ...HELPER, runSheetScope: "full" }, OTHER_HELPER] }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ host: { osnProfileId: "usr_bob", role: "viewer", createdAt: 1 } }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

      fireEvent.change(roleSelect("@bob"), { target: { value: "viewer" } });
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
      expect(
        screen.queryByRole("combobox", { name: /What @bob sees on the run sheet/i }),
      ).toBeNull();
      // The other helper keeps their role and what they see.
      expect((roleSelect("@cy") as HTMLSelectElement).value).toBe("helper");
      expect(scopeSelect("@cy").value).toBe("full");

      authFetchMock.mockResolvedValueOnce(
        json({
          host: { osnProfileId: "usr_bob", role: "helper", createdAt: 1, runSheetScope: "own" },
        }),
      );
      fireEvent.change(roleSelect("@bob"), { target: { value: "helper" } });
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(2));
      expect(scopeSelect("@bob").value).toBe("own");
    });
  });

  it("hides the add form and remove controls for a VIEWER co-host (read-only)", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ hosts: [{ osnProfileId: "usr_bob", role: "host", createdAt: 1 }] }),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add host/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/i })).toBeNull();
  });

  describe("leaving the wedding", () => {
    const hostsBody = () =>
      json({ hosts: [{ osnProfileId: "usr_bob", role: "viewer", createdAt: 1 }] });

    it("offers no leave control unless the dashboard hands it one", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      expect(screen.queryByRole("button", { name: /Leave this wedding/i })).toBeNull();
    });

    it("asks first, then sends DELETE /hosts/me and reports the leave after the toast", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      authFetchMock.mockResolvedValueOnce(json({ left: true }));
      const order: string[] = [];
      toastSuccess.mockImplementation(() => order.push("toast"));
      const onLeft = vi.fn(() => order.push("left"));
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" canLeave onLeft={onLeft} />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      // Opening the dialog sends nothing.
      expect(authFetchMock).toHaveBeenCalledTimes(1);
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));

      await waitFor(() => expect(onLeft).toHaveBeenCalledTimes(1));
      const [url, init] = authFetchMock.mock.calls[1]!;
      expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts/me");
      expect((init as RequestInit).method).toBe("DELETE");
      expect(order).toEqual(["toast", "left"]);
    });

    it("sends nothing when the confirmation is cancelled", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      const onLeft = vi.fn();
      render(() => <HostsPanel weddingId="wed_a" callerRole="editor" canLeave onLeft={onLeft} />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Cancel/i }));
      expect(authFetchMock).toHaveBeenCalledTimes(1);
      expect(onLeft).not.toHaveBeenCalled();
    });

    it("treats a 403 as already gone, and leaves the list to the dashboard's recheck", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      authFetchMock.mockResolvedValueOnce(json({ error: "forbidden" }, 403));
      const onLeft = vi.fn();
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" canLeave onLeft={onLeft} />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
      expect(String(toastSuccess.mock.calls[0]![0])).toMatch(/no longer a host/i);
      expect(toastError).not.toHaveBeenCalled();
      // The 403 already triggered the dashboard's list recheck; a local drop
      // would make it ask twice.
      expect(onLeft).not.toHaveBeenCalled();
    });

    it("shows a plain error on a 500 and keeps the wedding", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      authFetchMock.mockResolvedValueOnce(json({ error: "Could not leave this wedding" }, 500));
      const onLeft = vi.fn();
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" canLeave onLeft={onLeft} />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(String(toastError.mock.calls[0]![0])).toMatch(/try again/i);
      expect(onLeft).not.toHaveBeenCalled();
    });

    it("sends a signed-out organiser to sign in", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      authFetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
      const onLeft = vi.fn();
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" canLeave onLeft={onLeft} />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));
      await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
      expect(onLeft).not.toHaveBeenCalled();
    });

    it("holds the dialog open and disabled while the leave is in flight", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      let settle!: (res: Response) => void;
      authFetchMock.mockReturnValueOnce(new Promise<Response>((r) => (settle = r)));
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" canLeave />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));

      const confirm = await screen.findByRole("button", { name: /Leaving…/i });
      expect((confirm as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole("button", { name: /Cancel/i }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      settle(json({ left: true }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
    });

    it("sends an expired session to sign in", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      authFetchMock.mockRejectedValueOnce(new Error("AuthExpiredError"));
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" canLeave />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));
      await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    });

    it("says the API may be down on a network error, and keeps the wedding", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      authFetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      const onLeft = vi.fn();
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" canLeave onLeft={onLeft} />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(String(toastError.mock.calls[0]![0])).toMatch(/API running/i);
      expect(onLeft).not.toHaveBeenCalled();
    });

    it("keeps the wedding and tells the last owner what would let them go", async () => {
      authFetchMock.mockResolvedValueOnce(hostsBody());
      authFetchMock.mockResolvedValueOnce(json({ error: "last_owner" }, 409));
      const onLeft = vi.fn();
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" canLeave onLeft={onLeft} />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(String(toastError.mock.calls[0]![0])).toMatch(/only owner/i);
      expect(String(toastError.mock.calls[0]![0])).toMatch(/delete the wedding/i);
      expect(onLeft).not.toHaveBeenCalled();
    });

    it("keeps the wedding and tells the payout account's holder to hand it over first", async () => {
      // A page read before this owner connected the wedding's Stripe account.
      activeProfileIdMock.mockImplementation(() => "usr_me");
      authFetchMock.mockResolvedValueOnce(
        json({
          hosts: [
            { osnProfileId: "usr_me", role: "owner", createdAt: 1 },
            { osnProfileId: "usr_bob", role: "owner", createdAt: 2 },
          ],
        }),
      );
      authFetchMock.mockResolvedValueOnce(json({ error: "holds_payout_account" }, 409));
      const onLeft = vi.fn();
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" canLeave onLeft={onLeft} />);
      await waitFor(() => expect(screen.getByText("usr_bob")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      const words = String(toastError.mock.calls[0]![0]);
      expect(words).toBe(
        "You connected the Stripe account money gifts are paid into. Hand money gifts to another owner or disconnect your account in Money gifts before you leave or step down.",
      );
      expect(words).not.toMatch(/only owner/i);
      expect(onLeft).not.toHaveBeenCalled();
      // The seat is marked now, and the leave and step-down say why.
      const note = await screen.findByTestId("payout-holder-note");
      const own = screen.getByRole("combobox", { name: "Your role on this wedding" });
      expect(own.getAttribute("aria-describedby")).toBe(note.id);
      const leaveNote = await screen.findByTestId("leave-payout-holder-note");
      expect(
        screen
          .getByRole("button", { name: /Leave this wedding/i })
          .getAttribute("aria-describedby"),
      ).toBe(leaveNote.id);
    });

    it("still asks and leaves for an owner marked as the payout account's holder when the API agrees", async () => {
      activeProfileIdMock.mockImplementation(() => "usr_me");
      authFetchMock.mockResolvedValueOnce(
        json({
          hosts: [
            { osnProfileId: "usr_me", role: "owner", createdAt: 1, payoutHolder: true },
            { osnProfileId: "usr_bob", role: "owner", createdAt: 2 },
          ],
        }),
      );
      authFetchMock.mockResolvedValueOnce(json({ left: true }));
      const onLeft = vi.fn();
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" canLeave onLeft={onLeft} />);
      await screen.findByTestId("leave-payout-holder-note");

      fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
      fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));
      await waitFor(() => expect(onLeft).toHaveBeenCalledTimes(1));
      const [url, init] = authFetchMock.mock.calls[1]!;
      expect(String(url)).toBe("https://api.test/api/organiser/weddings/wed_a/hosts/me");
      expect((init as RequestInit).method).toBe("DELETE");
      expect(toastSuccess).toHaveBeenCalledWith("You've left this wedding.");
    });
  });

  it("redirects to login on a 401 during load", async () => {
    authFetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
  });

  // --- Handle autocomplete ---------------------------------------------------

  /** Convenience: the search response shape returned by /handle-search. */
  function searchJson(
    profiles: {
      profileId: string;
      handle: string;
      displayName: string | null;
      connected?: boolean;
    }[],
  ) {
    return json({ profiles });
  }

  /** Focus the add-co-host combobox — triggers the on-focus connections fetch. */
  function focusHandle() {
    fireEvent.focus(handleInput());
  }

  it("debounces the search and fetches suggestions for a 2+ char prefix", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] })); // initial load
    authFetchMock.mockResolvedValueOnce(
      searchJson([
        { profileId: "usr_alice", handle: "alice", displayName: "Alice" },
        { profileId: "usr_alina", handle: "alina", displayName: null },
      ]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("al");
    // Suggestions appear after the debounce + fetch resolves.
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());
    expect(screen.getByText("@alice")).toBeTruthy();
    expect(screen.getByText("@alina")).toBeTruthy();
    expect(screen.getByText("Alice")).toBeTruthy(); // displayName rendered

    // The second call is the debounced search hitting the handle-search endpoint.
    const [url] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/handle-search?q=al");
    // Exactly one search fetch despite a single multi-char input (debounced).
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it("searches a single character too — connections have no minimum length", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] })); // initial load
    authFetchMock.mockResolvedValueOnce(
      searchJson([{ profileId: "usr_zoe", handle: "zoe", displayName: "Zoe", connected: true }]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    // The old two-character floor existed for the global handle search; the
    // connection source has no namespace to enumerate, so one character is
    // enough to narrow a list the organiser already has access to.
    typeHandle("z");
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());
    expect(screen.getByText("@zoe")).toBeTruthy();
    const [url] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/handle-search?q=z");
  });

  // --- Connections-driven suggestions -----------------------------------------

  it("shows the organiser's OSN connections on focus, before a keystroke", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] })); // initial load
    authFetchMock.mockResolvedValueOnce(
      searchJson([
        { profileId: "usr_alina", handle: "alina", displayName: "Alina Rao", connected: true },
        { profileId: "usr_zoe", handle: "zoe", displayName: null, connected: true },
      ]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    focusHandle();
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());
    expect(screen.getByText("@alina")).toBeTruthy();
    expect(screen.getByText("@zoe")).toBeTruthy();
    // The caption is what makes an unprompted dropdown legible.
    expect(screen.getByText("From your OSN connections")).toBeTruthy();
    // An empty query is what asks the API for connections.
    const [url] = authFetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.test/api/organiser/handle-search?q=");
  });

  it("fetches the connections list once per focus cycle, not on every focus", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(
      searchJson([{ profileId: "usr_zoe", handle: "zoe", displayName: null, connected: true }]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    focusHandle();
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());
    fireEvent.blur(handleInput());
    focusHandle();
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());

    // Initial host load + exactly one connections fetch: re-focusing reopens the
    // cached list rather than spending another (rate-limited) request.
    expect(authFetchMock).toHaveBeenCalledTimes(2);
  });

  it("badges a connection in a mixed result list", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(
      searchJson([
        { profileId: "usr_alina", handle: "alina", displayName: "Alina Rao", connected: true },
        { profileId: "usr_alice", handle: "alice", displayName: "Alice", connected: false },
      ]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("al");
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());
    const options = screen.getAllByRole("option");
    // Connections lead the list (the API ranks them) and carry the badge; the
    // non-connection does not.
    expect(within(options[0]!).getByText("@alina")).toBeTruthy();
    expect(within(options[0]!).getByText(/Connected/i)).toBeTruthy();
    expect(within(options[1]!).queryByText(/Connected/i)).toBeNull();
    // No caption — this list isn't the plain connections browse.
    expect(screen.queryByText("From your OSN connections")).toBeNull();
  });

  it("omits the per-row badge when the whole list is connections", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(
      searchJson([{ profileId: "usr_zoe", handle: "zoe", displayName: null, connected: true }]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    focusHandle();
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());
    // The caption already says it — a badge on every row would be noise.
    expect(screen.getByText("From your OSN connections")).toBeTruthy();
    expect(within(screen.getByRole("option")).queryByText(/Connected/i)).toBeNull();
  });

  it("does NOT refetch connections when focusing an input that already has text", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(
      searchJson([
        { profileId: "usr_alina", handle: "alina", displayName: "Alina Rao", connected: true },
        { profileId: "usr_alice", handle: "alice", displayName: "Alice", connected: false },
      ]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("al");
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());
    fireEvent.blur(handleInput());
    focusHandle();

    // Refetching "" here would swap their filtered matches for the unfiltered
    // connections list and flip the caption — mid-edit, unprompted.
    await new Promise((r) => setTimeout(r, 50));
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("From your OSN connections")).toBeNull();
  });

  it("serves the cached connections on backspace-to-empty instead of refetching", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(
      searchJson([{ profileId: "usr_zoe", handle: "zoe", displayName: null, connected: true }]),
    );
    authFetchMock.mockResolvedValueOnce(
      searchJson([
        { profileId: "usr_alice", handle: "alice", displayName: null, connected: false },
      ]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    focusHandle();
    await waitFor(() => expect(screen.getByText("@zoe")).toBeTruthy());
    typeHandle("al");
    await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy());

    // Clearing the field re-shows the cached connections. The upstream query
    // for an empty search scans the organiser's whole connection list, so it
    // must not re-run every time they backspace.
    typeHandle("");
    await waitFor(() => expect(screen.getByText("@zoe")).toBeTruthy());
    expect(screen.getByText("From your OSN connections")).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(3);
  });

  it("re-pulls connections after an add, since the added host is now stale in the list", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] })); // initial load
    authFetchMock.mockResolvedValueOnce(
      searchJson([{ profileId: "usr_zoe", handle: "zoe", displayName: null, connected: true }]),
    );
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_zoe", handle: "zoe", role: "editor", createdAt: 2 } }, 201),
    );
    authFetchMock.mockResolvedValueOnce(searchJson([]));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    focusHandle();
    await waitFor(() => expect(screen.getByRole("option")).toBeTruthy());
    fireEvent.mouseDown(screen.getByRole("option", { name: /@zoe/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());

    // Without the post-add cache reset, @zoe would sit in the cached dropdown
    // forever — a suggestion whose click now leads straight to a 409.
    focusHandle();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(4));
    expect(String(authFetchMock.mock.calls[3]![0])).toBe(
      "https://api.test/api/organiser/handle-search?q=",
    );
  });

  it("a slow on-focus fetch cannot clobber a newer typed search", async () => {
    // Focus bypasses the debounce, so the on-focus fetch and the first
    // keystroke's fetch are routinely in flight together. If the focus response
    // lands last, the dropdown must NOT revert to the unfiltered list.
    let resolveFocusFetch: ((r: Response) => void) | undefined;
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] })); // initial load
    authFetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFocusFetch = resolve;
        }),
    );
    authFetchMock.mockResolvedValueOnce(
      searchJson([
        { profileId: "usr_alice", handle: "alice", displayName: null, connected: false },
      ]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    focusHandle(); // starts the (hanging) q= fetch
    typeHandle("al"); // debounces into the q=al fetch
    await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy());

    // The superseded focus response arrives late and must be discarded.
    resolveFocusFetch?.(
      searchJson([{ profileId: "usr_zoe", handle: "zoe", displayName: null, connected: true }]),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText("@alice")).toBeTruthy();
    expect(screen.queryByText("@zoe")).toBeNull();
    expect(screen.queryByText("From your OSN connections")).toBeNull();
  });

  it("fails soft (no dropdown) when the connections fetch errors on focus", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(json({ error: "nope" }, 500));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    focusHandle();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("listbox")).toBeNull();
    // Manual typing is untouched by a search outage.
    expect((handleInput() as HTMLInputElement).disabled).toBe(false);
  });

  it("fills the input when a suggestion is selected", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(
      searchJson([{ profileId: "usr_alice", handle: "alice", displayName: "Alice" }]),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("al");
    await waitFor(() => expect(screen.getByRole("option")).toBeTruthy());

    fireEvent.mouseDown(screen.getByRole("option", { name: /@alice/i }));
    // The input now holds the chosen handle and the list is gone. The box's
    // own value never carries the "@" — that's the fixed prefix rendered
    // beside it.
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect((handleInput() as HTMLInputElement).value).toBe("alice");
  });

  it("fails soft (no listbox) when the search endpoint errors", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] }));
    authFetchMock.mockResolvedValueOnce(json({ error: "nope" }, 500));
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("al");
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("still allows manual type-and-submit without picking a suggestion", async () => {
    // The user types and submits immediately, before the search debounce fires.
    // The add POST is therefore call #2; a default mock absorbs the trailing
    // debounced search so it can't reject unmatched.
    authFetchMock.mockImplementation(() => Promise.resolve(searchJson([])));
    authFetchMock.mockResolvedValueOnce(json({ hosts: [] })); // load
    authFetchMock.mockResolvedValueOnce(
      json({ host: { osnProfileId: "usr_bob", handle: "bob", role: "host", createdAt: 2 } }, 201),
    );
    render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
    await waitFor(() => expect(screen.getByText(/No co-hosts yet/i)).toBeTruthy());

    typeHandle("bob");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
    // The add request used the hosts POST endpoint, not the search endpoint.
    const postCall = authFetchMock.mock.calls.find(
      (c) => (c[1] as RequestInit | undefined)?.method === "POST",
    );
    expect(String(postCall?.[0])).toBe("https://api.test/api/organiser/weddings/wed_a/hosts");
  });

  describe("the people limit", () => {
    const owner = (name: string) => ({
      osnProfileId: `usr_${name}`,
      handle: name,
      role: "owner",
      createdAt: 1,
    });
    const viewer = (name: string) => ({
      osnProfileId: `usr_${name}`,
      handle: name,
      role: "viewer",
      createdAt: 2,
    });
    const AT_LIMIT = { used: 6, limit: 6, tier: "gold" };
    const UNDER = { used: 5, limit: 6, tier: "ivory" };

    /** The trailing debounced handle search, answered with nothing. */
    const quietSearch = () =>
      authFetchMock.mockImplementation(() => Promise.resolve(json({ profiles: [] })));

    const posts = () =>
      authFetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "POST");

    it("shows every member how many people the wedding holds against its limit", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), viewer("bob")], peopleLimit: { ...UNDER, used: 4 } }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
      await waitFor(() => expect(screen.getByText(/4 of 6 people/)).toBeTruthy());
      expect(screen.getByText(/first two owners don't count/i)).toBeTruthy();
    });

    it("shows no count when an older API sends none, and keeps the add form", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [owner("alice")] }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@alice")).toBeTruthy());
      expect(screen.queryByText(/ of \d+ people/)).toBeNull();
      expect(handleInput()).toBeTruthy();
    });

    it("offers an owner the upgrade instead of the add form at the limit", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben"), viewer("bob")], peopleLimit: AT_LIMIT }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() =>
        expect(screen.getByText(/reached its plan's limit of 6 people/i)).toBeTruthy(),
      );
      expect(screen.queryByRole("combobox", { name: /OSN handle/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /Add host/i })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Upgrade to Gold" }));
      expect(screen.getByRole("dialog", { name: "Upgrade" }).textContent).toContain(
        "Upgrade dialog for gold from settings",
      );
      fireEvent.click(screen.getByRole("button", { name: "Close upgrade" }));
      expect(screen.queryByRole("dialog", { name: "Upgrade" })).toBeNull();
    });

    it("says plainly when no plan holds more, and offers no upgrade", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({
          hosts: [owner("alice"), owner("ben")],
          peopleLimit: { used: 40, limit: 40, tier: null },
        }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/No plan holds more/i)).toBeTruthy());
      expect(screen.queryByRole("button", { name: /Upgrade to/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Add/i })).toBeNull();
    });

    it("shows a viewer the count at the limit, but no offer", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: AT_LIMIT }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
      await waitFor(() => expect(screen.getByText(/6 of 6 people/)).toBeTruthy());
      expect(screen.queryByRole("button", { name: /Upgrade to/i })).toBeNull();
    });

    it("keeps an add-as-owner form at the limit while the wedding has one owner", async () => {
      quietSearch();
      activeProfileIdMock.mockImplementation(() => "usr_alice");
      authFetchMock.mockResolvedValueOnce(json({ hosts: [owner("alice")], peopleLimit: AT_LIMIT }));
      authFetchMock.mockResolvedValueOnce(
        json(
          {
            host: { osnProfileId: "usr_bob", handle: "bob", role: "owner", createdAt: 3 },
            peopleLimit: AT_LIMIT,
          },
          201,
        ),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/can still add a second owner/i)).toBeTruthy());
      // The way out is there too.
      expect(screen.getByRole("button", { name: "Upgrade to Gold" })).toBeTruthy();

      typeHandle("bob");
      fireEvent.click(screen.getByRole("button", { name: /Add as owner/i }));
      // Making someone an owner hands them everything, so it asks first.
      expect(screen.getByText(/Add @bob as an owner\?/i)).toBeTruthy();
      expect(posts()).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: /Yes, add them as an owner/i }));

      await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
      expect(JSON.parse(String((posts()[0]![1] as RequestInit).body))).toEqual({
        handle: "@bob",
        role: "owner",
      });
      // Two owners now, so the offer replaces the form.
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /Add as owner/i })).toBeNull(),
      );
    });

    it("sends nothing when the add-as-owner confirmation is cancelled", async () => {
      quietSearch();
      authFetchMock.mockResolvedValueOnce(json({ hosts: [owner("alice")], peopleLimit: AT_LIMIT }));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/can still add a second owner/i)).toBeTruthy());
      typeHandle("bob");
      fireEvent.click(screen.getByRole("button", { name: /Add as owner/i }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByText(/Add @bob as an owner\?/i)).toBeNull());
      expect(posts()).toHaveLength(0);
    });

    it("swaps the form for the offer when an add is refused at the limit (409)", async () => {
      quietSearch();
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: UNDER }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ error: "people_limit_reached", ...AT_LIMIT }, 409),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/5 of 6 people/)).toBeTruthy());

      typeHandle("bob");
      fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Upgrade to Gold" })).toBeTruthy(),
      );
      expect(screen.getByText(/6 of 6 people/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Add host/i })).toBeNull();
    });

    it("moves into the limit after an add and back out after a removal", async () => {
      quietSearch();
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: UNDER }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ host: viewer("bob"), peopleLimit: AT_LIMIT }, 201),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ removed: true, osnProfileId: "usr_bob", peopleLimit: UNDER }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/5 of 6 people/)).toBeTruthy());

      typeHandle("bob");
      fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Upgrade to Gold" })).toBeTruthy(),
      );

      fireEvent.click(screen.getByRole("button", { name: "Remove @bob" }));
      await waitFor(() => expect(screen.getByRole("button", { name: /Add host/i })).toBeTruthy());
      expect(screen.getByText(/5 of 6 people/)).toBeTruthy();
    });

    it("words a role change the limit refused, and keeps the seat's role", async () => {
      activeProfileIdMock.mockImplementation(() => "usr_alice");
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: AT_LIMIT }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ error: "people_limit_reached", ...AT_LIMIT }, 409),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@ben")).toBeTruthy());

      fireEvent.change(roleSelect("@ben"), { target: { value: "viewer" } });
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "This wedding has reached its plan's limit of 6 people. Remove someone, or upgrade to Gold.",
        ),
      );
      expect((roleSelect("@ben") as HTMLSelectElement).value).toBe("owner");
    });

    it("updates the count from a role change the API accepted", async () => {
      activeProfileIdMock.mockImplementation(() => "usr_alice");
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben"), viewer("bob")], peopleLimit: UNDER }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({
          host: { osnProfileId: "usr_ben", role: "viewer", createdAt: 1 },
          peopleLimit: AT_LIMIT,
        }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/5 of 6 people/)).toBeTruthy());
      fireEvent.change(roleSelect("@ben"), { target: { value: "viewer" } });
      await waitFor(() => expect(screen.getByText(/6 of 6 people/)).toBeTruthy());
    });

    it("moves to the offer when a refused role change reports the limit", async () => {
      activeProfileIdMock.mockImplementation(() => "usr_alice");
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: UNDER }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ error: "people_limit_reached", ...AT_LIMIT }, 409),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/5 of 6 people/)).toBeTruthy());
      fireEvent.change(roleSelect("@ben"), { target: { value: "viewer" } });
      await waitFor(() => expect(screen.getByText(/6 of 6 people/)).toBeTruthy());
      expect(screen.getByRole("button", { name: "Upgrade to Gold" })).toBeTruthy();
    });

    it("keeps the add-as-owner form when an add for a one-owner wedding is refused at the limit", async () => {
      quietSearch();
      authFetchMock.mockResolvedValueOnce(json({ hosts: [owner("alice")], peopleLimit: UNDER }));
      authFetchMock.mockResolvedValueOnce(
        json({ error: "people_limit_reached", ...AT_LIMIT }, 409),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/5 of 6 people/)).toBeTruthy());

      typeHandle("bob");
      fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /Add as owner/i })).toBeTruthy(),
      );
      expect(screen.getAllByText(/can still add a second owner/i).length).toBeGreaterThan(0);
      // The refusal stays with the box it is about.
      expect(
        screen.getAllByText(/reached its plan's limit of 6 people/i).length,
      ).toBeGreaterThanOrEqual(2);
    });

    it("offers no owner to a wedding already over its limit", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({
          hosts: [owner("alice"), viewer("bob")],
          peopleLimit: { used: 7, limit: 6, tier: "gold" },
        }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() =>
        expect(screen.getByText(/more than its plan's limit of 6/i)).toBeTruthy(),
      );
      expect(screen.queryByRole("button", { name: /Add as owner/i })).toBeNull();
      expect(screen.queryByText(/can still add a second owner/i)).toBeNull();
      expect(screen.getByRole("button", { name: "Upgrade to Gold" })).toBeTruthy();
    });

    it("words a limit refusal whose body carries no count, keeping the count it had", async () => {
      quietSearch();
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: UNDER }),
      );
      authFetchMock.mockResolvedValueOnce(json({ error: "people_limit_reached" }, 409));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/5 of 6 people/)).toBeTruthy());

      typeHandle("bob");
      fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
      await waitFor(() =>
        expect(
          screen.getByText("This wedding has reached its plan's limit of people."),
        ).toBeTruthy(),
      );
      expect(screen.getByText(/5 of 6 people/)).toBeTruthy();
      expect(screen.getByRole("button", { name: /Add host/i })).toBeTruthy();
    });

    it("words a refused role change whose body carries no count", async () => {
      activeProfileIdMock.mockImplementation(() => "usr_alice");
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: UNDER }),
      );
      authFetchMock.mockResolvedValueOnce(json({ error: "people_limit_reached" }, 409));
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText("@ben")).toBeTruthy());
      fireEvent.change(roleSelect("@ben"), { target: { value: "viewer" } });
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "This wedding has reached its plan's limit of people.",
        ),
      );
    });

    it("moves focus to the offer and announces it when a refused add takes the form away", async () => {
      quietSearch();
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: UNDER }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ error: "people_limit_reached", ...AT_LIMIT }, 409),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/5 of 6 people/)).toBeTruthy());

      typeHandle("bob");
      fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("reached its plan's limit of 6 people");
      // Focus sits on the notice itself, not on the page behind it.
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement?.contains(alert)).toBe(true);
    });

    it("moves focus to the offer when an add fills the last place", async () => {
      quietSearch();
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: UNDER }),
      );
      authFetchMock.mockResolvedValueOnce(
        json({ host: viewer("bob"), peopleLimit: AT_LIMIT }, 201),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/5 of 6 people/)).toBeTruthy());

      typeHandle("bob");
      fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
      const alert = await screen.findByRole("alert");
      // Focus sits on the notice itself, not on the page behind it.
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement?.contains(alert)).toBe(true);
    });

    it("does not announce a limit that was already there when the panel opened", async () => {
      authFetchMock.mockResolvedValueOnce(
        json({ hosts: [owner("alice"), owner("ben")], peopleLimit: AT_LIMIT }),
      );
      render(() => <HostsPanel weddingId="wed_a" callerRole="owner" />);
      await waitFor(() => expect(screen.getByText(/6 of 6 people/)).toBeTruthy());
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });
});

describe("HostsPanel — reopening on its last read", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
  });

  const bob = { osnProfileId: "usr_bob", handle: "bob", role: "editor", createdAt: 1 };

  it("reads again once the seats are marked stale, and not before", async () => {
    authFetchMock.mockResolvedValue(json({ hosts: [bob] }));
    const first = render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
    first.unmount();

    const second = render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    expect(screen.getByText("@bob")).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    second.unmount();

    // A seat write elsewhere, or the socket, marks the seats stale.
    invalidateHosts("wed_a");
    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
  });

  it("reopens on the seat count the list was cut short at", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [bob], total: 5 }));
    const first = render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(screen.getByText(/Showing 1 of 5 co-hosts/)).toBeTruthy());
    first.unmount();

    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    expect(screen.getByText(/Showing 1 of 5 co-hosts/)).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("HostsPanel — the open wedding's members-changed signal", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
  });

  const bob = { osnProfileId: "usr_bob", handle: "bob", role: "editor", createdAt: 1 };
  const carol = { osnProfileId: "usr_carol", handle: "carol", role: "viewer", createdAt: 2 };

  function renderWithSignal() {
    const [changed, setChanged] = createSignal(0);
    render(() => (
      <MembersChangedContext value={changed}>
        <HostsPanel weddingId="wed_a" callerRole="viewer" />
      </MembersChangedContext>
    ));
    // One socket message per call, each drawn before the next, as two
    // messages arrive in two tasks.
    return () => {
      setChanged((n) => n + 1);
      flush();
    };
  }

  it("reads again on the next opening after a signal's read is refused", async () => {
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [bob, carol] }))
      .mockResolvedValueOnce(json({ error: "Forbidden" }, 403));
    const signal = renderWithSignal();
    await waitFor(() => expect(screen.getByText("@carol")).toBeTruthy());
    signal();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    cleanup();

    authFetchMock.mockResolvedValueOnce(json({ hosts: [bob] }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    // Not drawn from the read before the refusal: the seats are read again.
    expect(screen.queryByText("@carol")).toBeNull();
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
    expect(authFetchMock).toHaveBeenCalledTimes(3);
  });

  it("reads the seats again on each signal and shows the new list", async () => {
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [bob, carol] }))
      .mockResolvedValueOnce(json({ hosts: [{ ...bob, role: "viewer" }] }));
    const signal = renderWithSignal();
    await waitFor(() => expect(screen.getByText("@carol")).toBeTruthy());

    signal();
    await waitFor(() => expect(screen.queryByText("@carol")).toBeNull());
    expect(screen.getByText("@bob")).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(String(authFetchMock.mock.calls[1]![0])).toBe(
      "https://api.test/api/organiser/weddings/wed_a/hosts",
    );
  });

  it("keeps the list on screen, with no error, when a signalled read fails", async () => {
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [bob] }))
      .mockResolvedValueOnce(json({ error: "down" }, 500));
    const signal = renderWithSignal();
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    signal();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByText("@bob")).toBeTruthy();
    expect(screen.queryByText(/Could not load hosts/)).toBeNull();
  });

  it("keeps only the newest read's answer when two overlap", async () => {
    let releaseFirst: (res: Response) => void = () => {};
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [bob] }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => (releaseFirst = resolve)))
      .mockResolvedValueOnce(json({ hosts: [bob, carol] }));
    const signal = renderWithSignal();
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());

    signal();
    signal();
    await waitFor(() => expect(screen.getByText("@carol")).toBeTruthy());
    releaseFirst(json({ hosts: [] }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.getByText("@carol")).toBeTruthy();
    // The older read was overtaken by a newer one, not by a write: nothing is
    // read again for it.
    expect(authFetchMock).toHaveBeenCalledTimes(3);
  });

  it("shows a failed first read, and clears it when a signalled read succeeds", async () => {
    authFetchMock
      .mockResolvedValueOnce(json({ error: "down" }, 500))
      .mockResolvedValueOnce(json({ hosts: [bob] }));
    const signal = renderWithSignal();
    await waitFor(() => expect(screen.getByText(/Could not load hosts/)).toBeTruthy());

    signal();
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
    expect(screen.queryByText(/Could not load hosts/)).toBeNull();
  });

  it("keeps its own removal when a re-read that started before it lands after it", async () => {
    let releaseStale: (res: Response) => void = () => {};
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [bob, carol] }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => (releaseStale = resolve)))
      .mockResolvedValueOnce(json({ removed: true }));
    const [changed, setChanged] = createSignal(0);
    render(() => (
      <MembersChangedContext value={changed}>
        <HostsPanel weddingId="wed_a" callerRole="owner" />
      </MembersChangedContext>
    ));
    await waitFor(() => expect(screen.getByText("@carol")).toBeTruthy());

    setChanged(1);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Remove @bob" }));
    await waitFor(() => expect(screen.queryByText("@bob")).toBeNull());
    expect(screen.getByText("@carol")).toBeTruthy();

    // The read sent before the removal answers with the old list. It is
    // dropped, and the seats are read again, now that the removal is over.
    const dee = { osnProfileId: "usr_dee", handle: "dee", role: "viewer", createdAt: 3 };
    authFetchMock.mockResolvedValueOnce(json({ hosts: [carol, dee] }));
    releaseStale(json({ hosts: [bob, carol] }));
    await waitFor(() => expect(screen.getByText("@dee")).toBeTruthy());
    expect(screen.queryByText("@bob")).toBeNull();
    expect(screen.getByText("@carol")).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(4);
  });

  // An add's own signal can reach the tab before the add's answer. The read it
  // asks for waits for the answer, so it shows what another owner did meanwhile
  // and never lands under the add.
  it("reads the seats once its own add has answered, when the add's signal lands first", async () => {
    let answerAdd: (res: Response) => void = () => {};
    const dee = { osnProfileId: "usr_dee", handle: "dee", role: "viewer", createdAt: 3 };
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [carol] }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => (answerAdd = resolve)))
      .mockResolvedValueOnce(json({ hosts: [carol, { ...bob, role: "viewer" }, dee] }));
    const [changed, setChanged] = createSignal(0);
    render(() => (
      <MembersChangedContext value={changed}>
        <HostsPanel weddingId="wed_a" callerRole="owner" />
      </MembersChangedContext>
    ));
    await waitFor(() => expect(screen.getByText("@carol")).toBeTruthy());

    typeHandle("bob");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    setChanged(1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Nothing is read while the add is out.
    expect(authFetchMock).toHaveBeenCalledTimes(2);

    answerAdd(json({ host: { ...bob, role: "viewer" } }, 201));

    await waitFor(() => expect(screen.getByText("@dee")).toBeTruthy());
    expect(screen.getByText("@bob")).toBeTruthy();
    expect(authFetchMock).toHaveBeenCalledTimes(3);
    expect(String(authFetchMock.mock.calls[2]![0])).toBe(
      "https://api.test/api/organiser/weddings/wed_a/hosts",
    );

    // The read is paid: a later write that no signal crossed reads nothing.
    authFetchMock.mockResolvedValueOnce(json({ removed: true }));
    fireEvent.click(screen.getByRole("button", { name: "Remove @dee" }));
    await waitFor(() => expect(screen.queryByText("@dee")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(authFetchMock).toHaveBeenCalledTimes(4);
  });

  it("keeps the list, with no error, when the read after its own write fails", async () => {
    let answerAdd: (res: Response) => void = () => {};
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [carol] }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => (answerAdd = resolve)))
      .mockResolvedValueOnce(json({ error: "down" }, 500));
    const [changed, setChanged] = createSignal(0);
    render(() => (
      <MembersChangedContext value={changed}>
        <HostsPanel weddingId="wed_a" callerRole="owner" />
      </MembersChangedContext>
    ));
    await waitFor(() => expect(screen.getByText("@carol")).toBeTruthy());

    typeHandle("bob");
    fireEvent.click(screen.getByRole("button", { name: /Add host/i }));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    setChanged(1);
    answerAdd(json({ host: { ...bob, role: "viewer" } }, 201));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.getByText("@bob")).toBeTruthy();
    expect(screen.getByText("@carol")).toBeTruthy();
    expect(screen.queryByText(/Could not load hosts/)).toBeNull();
  });

  it("reads the seats on a signal once its own role change has answered", async () => {
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [bob, carol] }))
      .mockResolvedValueOnce(json({ host: { ...bob, role: "viewer" } }))
      .mockResolvedValueOnce(json({ hosts: [{ ...bob, role: "viewer" }, carol] }));
    const [changed, setChanged] = createSignal(0);
    render(() => (
      <MembersChangedContext value={changed}>
        <HostsPanel weddingId="wed_a" callerRole="owner" />
      </MembersChangedContext>
    ));
    await waitFor(() => expect(screen.getByText("@carol")).toBeTruthy());

    // A step down goes straight through, with no question.
    fireEvent.change(roleSelect("@bob"), { target: { value: "viewer" } });
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect((roleSelect("@bob") as HTMLSelectElement).disabled).toBe(false));
    setChanged(1);

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    expect(String(authFetchMock.mock.calls[2]![0])).toBe(
      "https://api.test/api/organiser/weddings/wed_a/hosts",
    );
  });

  describe("a helper's scope", () => {
    const helper = {
      hostId: "whost_dee",
      osnProfileId: "usr_dee",
      handle: "dee",
      role: "helper",
      createdAt: 3,
      runSheetScope: "own",
    };
    const scopeSelect = () =>
      screen.getByRole("combobox", {
        name: /What @dee sees on the run sheet/i,
      }) as HTMLSelectElement;

    function renderAsOwner() {
      const [changed, setChanged] = createSignal(0);
      render(() => (
        <MembersChangedContext value={changed}>
          <HostsPanel weddingId="wed_a" callerRole="owner" />
        </MembersChangedContext>
      ));
      return () => setChanged((n) => n + 1);
    }

    it("keeps its own narrowing when a re-read sent before it answers after it", async () => {
      let releaseStale: (res: Response) => void = () => {};
      const full = { ...helper, runSheetScope: "full" };
      authFetchMock
        .mockResolvedValueOnce(json({ hosts: [bob, full] }))
        .mockReturnValueOnce(new Promise<Response>((resolve) => (releaseStale = resolve)))
        .mockResolvedValueOnce(
          json({ host: { osnProfileId: "usr_dee", role: "helper", runSheetScope: "own" } }),
        );
      const signal = renderAsOwner();
      await waitFor(() => expect(scopeSelect().value).toBe("full"));

      signal();
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      // Narrowing goes straight through, with no question.
      fireEvent.change(scopeSelect(), { target: { value: "own" } });
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(scopeSelect().getAttribute("aria-busy")).not.toBe("true"));
      expect(scopeSelect().value).toBe("own");

      // The read sent before the write answers with the old scope. It is
      // dropped, and the seats are read again now the write is over.
      authFetchMock.mockResolvedValueOnce(json({ hosts: [bob, { ...helper }] }));
      releaseStale(json({ hosts: [bob, full] }));
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(4));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(scopeSelect().value).toBe("own");
    });

    // A read sent before the owner's scope change can answer before the change
    // does. It must not put the old scope back, rebuild the row under the
    // owner's keyboard, or end the busy state of a write still out.
    it("keeps a scope write that is out, its row and the focus, when a stale read answers first", async () => {
      let releaseStale: (res: Response) => void = () => {};
      let answerPut: (res: Response) => void = () => {};
      const full = { ...helper, runSheetScope: "full" };
      authFetchMock
        .mockResolvedValueOnce(json({ hosts: [bob, full] }))
        .mockReturnValueOnce(new Promise<Response>((resolve) => (releaseStale = resolve)))
        .mockReturnValueOnce(new Promise<Response>((resolve) => (answerPut = resolve)))
        .mockResolvedValueOnce(json({ hosts: [bob, { ...helper }] }));
      const signal = renderAsOwner();
      await waitFor(() => expect(scopeSelect().value).toBe("full"));
      const select = scopeSelect();
      select.focus();

      signal();
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      fireEvent.change(select, { target: { value: "own" } });
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
      expect(select.getAttribute("aria-busy")).toBe("true");

      // The read sent before the PUT answers first, with the old scope.
      releaseStale(json({ hosts: [bob, full] }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(scopeSelect()).toBe(select);
      expect(select.isConnected).toBe(true);
      expect(select.value).toBe("own");
      expect(select.getAttribute("aria-busy")).toBe("true");
      expect(document.activeElement).toBe(select);
      expect(authFetchMock).toHaveBeenCalledTimes(3);

      answerPut(json({ host: { osnProfileId: "usr_dee", role: "helper", runSheetScope: "own" } }));

      // Once the PUT is over, the dropped read is sent again, and the row it
      // reads back is the one on screen.
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(4));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(scopeSelect()).toBe(select);
      expect(select.value).toBe("own");
      expect(select.getAttribute("aria-busy")).not.toBe("true");
      expect(document.activeElement).toBe(select);
    });

    it.each([
      ["a helper's scope select", () => scopeSelect()],
      ["a co-host's role select", () => roleSelect("@bob")],
    ])("keeps the owner's focus on %s when a re-read did not change the row", async (_l, find) => {
      authFetchMock
        .mockResolvedValueOnce(json({ hosts: [bob, helper] }))
        .mockResolvedValueOnce(json({ hosts: [{ ...bob }, { ...helper }] }));
      const signal = renderAsOwner();
      await waitFor(() => expect(scopeSelect().value).toBe("own"));
      const select = find();
      select.focus();
      expect(document.activeElement).toBe(select);

      // A signal from a change elsewhere: this list reads back the same.
      signal();
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(find()).toBe(select);
      expect(select.isConnected).toBe(true);
      expect(document.activeElement).toBe(select);
    });

    it("keeps the focus on a scope select its own write moved, when the write's signal reads it back", async () => {
      const full = { ...helper, runSheetScope: "full" };
      authFetchMock
        .mockResolvedValueOnce(json({ hosts: [bob, full] }))
        .mockResolvedValueOnce(
          json({ host: { osnProfileId: "usr_dee", role: "helper", runSheetScope: "own" } }),
        )
        .mockResolvedValueOnce(json({ hosts: [bob, { ...helper }] }));
      const signal = renderAsOwner();
      await waitFor(() => expect(scopeSelect().value).toBe("full"));
      const select = scopeSelect();
      select.focus();

      fireEvent.change(select, { target: { value: "own" } });
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(select.getAttribute("aria-busy")).not.toBe("true"));
      // The write's own signal reads the list back with the scope it set.
      signal();
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(scopeSelect()).toBe(select);
      expect(select.value).toBe("own");
      expect(document.activeElement).toBe(select);
    });

    it("drops a read sent before its own scope write even when a newer read is out", async () => {
      let releaseStale: (res: Response) => void = () => {};
      let releaseNewer: (res: Response) => void = () => {};
      const full = { ...helper, runSheetScope: "full" };
      authFetchMock
        .mockResolvedValueOnce(json({ hosts: [bob, full] }))
        .mockReturnValueOnce(new Promise<Response>((resolve) => (releaseStale = resolve)))
        .mockResolvedValueOnce(
          json({ host: { osnProfileId: "usr_dee", role: "helper", runSheetScope: "own" } }),
        )
        .mockReturnValueOnce(new Promise<Response>((resolve) => (releaseNewer = resolve)));
      const signal = renderAsOwner();
      await waitFor(() => expect(scopeSelect().value).toBe("full"));

      signal();
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
      fireEvent.change(scopeSelect(), { target: { value: "own" } });
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(scopeSelect().getAttribute("aria-busy")).not.toBe("true"));
      signal();
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(4));

      releaseStale(json({ hosts: [bob, full] }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(scopeSelect().value).toBe("own");

      releaseNewer(json({ hosts: [bob, { ...helper }] }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(scopeSelect().value).toBe("own");
    });

    it("rebuilds a row a re-read changed, and shows what changed", async () => {
      authFetchMock.mockResolvedValueOnce(json({ hosts: [bob, helper] })).mockResolvedValueOnce(
        json({
          hosts: [
            { ...bob, role: "viewer" },
            { ...helper, runSheetScope: "full" },
          ],
        }),
      );
      const signal = renderAsOwner();
      await waitFor(() => expect(scopeSelect().value).toBe("own"));
      expect((roleSelect("@bob") as HTMLSelectElement).value).toBe("editor");

      // Another owner made Bob a viewer and opened Dee's run sheet.
      signal();

      await waitFor(() => expect((roleSelect("@bob") as HTMLSelectElement).value).toBe("viewer"));
      expect(scopeSelect().value).toBe("full");
    });
  });

  it("drops a read sent before its own removal even when a newer read is out", async () => {
    let releaseStale: (res: Response) => void = () => {};
    let releaseNewer: (res: Response) => void = () => {};
    authFetchMock
      .mockResolvedValueOnce(json({ hosts: [bob, carol] }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => (releaseStale = resolve)))
      .mockResolvedValueOnce(json({ removed: true }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => (releaseNewer = resolve)));
    const [changed, setChanged] = createSignal(0);
    render(() => (
      <MembersChangedContext value={changed}>
        <HostsPanel weddingId="wed_a" callerRole="owner" />
      </MembersChangedContext>
    ));
    await waitFor(() => expect(screen.getByText("@carol")).toBeTruthy());

    setChanged(1);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Remove @bob" }));
    await waitFor(() => expect(screen.queryByText("@bob")).toBeNull());
    // The removal's own signal sends a newer read, still out.
    setChanged(2);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(4));

    // The read sent before the removal answers first, with the old list.
    releaseStale(json({ hosts: [bob, carol] }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByText("@bob")).toBeNull();

    releaseNewer(json({ hosts: [carol] }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByText("@bob")).toBeNull();
    expect(screen.getByText("@carol")).toBeTruthy();
  });

  it("shows no load error when the first read fails after a newer read has answered", async () => {
    let failFirst: (err: Error) => void = () => {};
    authFetchMock
      .mockReturnValueOnce(new Promise<Response>((_resolve, reject) => (failFirst = reject)))
      .mockResolvedValueOnce(json({ hosts: [bob] }));
    const signal = renderWithSignal();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));

    signal();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 10));
    failFirst(new Error("network"));

    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
    expect(screen.queryByText(/Could not load hosts/)).toBeNull();
  });

  it("reads once with no socket above it", async () => {
    authFetchMock.mockResolvedValueOnce(json({ hosts: [bob] }));
    render(() => <HostsPanel weddingId="wed_a" callerRole="viewer" />);
    await waitFor(() => expect(screen.getByText("@bob")).toBeTruthy());
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });
});
