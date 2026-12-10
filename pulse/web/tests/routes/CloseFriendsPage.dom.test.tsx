import { cleanup, fireEvent, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderRouted } from "../helpers/router";

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../helpers/toast");
  return toastMock();
});
import { authState, fakeSession } from "../helpers/auth";
import { mockToastError, mockToastSuccess } from "../helpers/toast";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../helpers/auth");
  return rpAuthSolidMock();
});

const mockList = vi.fn();
const mockCandidates = vi.fn();
const mockAdd = vi.fn();
const mockRemove = vi.fn();
vi.mock("../../src/lib/closeFriends", () => ({
  listCloseFriends: (...args: unknown[]) => mockList(...args),
  listCloseFriendCandidates: (...args: unknown[]) => mockCandidates(...args),
  addCloseFriend: (...args: unknown[]) => mockAdd(...args),
  removeCloseFriend: (...args: unknown[]) => mockRemove(...args),
}));

import { CloseFriendsPage } from "../../src/routes/close-friends";

const render = renderRouted;

const carol = { profileId: "usr_carol", handle: "carol", displayName: "Carol", avatarUrl: null };
const dave = { profileId: "usr_dave", handle: "dave", displayName: "Dave", avatarUrl: null };
const bob = { profileId: "usr_bob", handle: "bob", displayName: "Bob", avatarUrl: null };

function section(
  getByRole: (role: string, options: { name: string }) => HTMLElement,
  name: string,
) {
  return within(getByRole("heading", { name }).parentElement!);
}

describe("CloseFriendsPage", () => {
  beforeEach(() => {
    authState.session = fakeSession();
    mockList.mockResolvedValue([]);
    mockCandidates.mockResolvedValue([]);
    mockAdd.mockResolvedValue({ ok: true });
    mockRemove.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    cleanup();
    mockList.mockReset();
    mockCandidates.mockReset();
    mockAdd.mockReset();
    mockRemove.mockReset();
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
  });

  it("renders sign-in prompt when not authenticated", () => {
    authState.session = null;
    const { getByText } = render(() => <CloseFriendsPage />);
    expect(getByText(/Sign in to manage close friends/)).toBeTruthy();
  });

  it("renders empty state when no close friends and no connections", async () => {
    const { getByText } = render(() => <CloseFriendsPage />);
    await waitFor(() => {
      expect(getByText(/No close friends yet/)).toBeTruthy();
    });
  });

  it("renders close-friend rows from the API", async () => {
    mockList.mockResolvedValueOnce([
      { profileId: "usr_bob", handle: "bob", displayName: "Bob", avatarUrl: null },
    ]);
    const { findByText } = render(() => <CloseFriendsPage />);
    expect(await findByText("Bob")).toBeTruthy();
    expect(await findByText("@bob")).toBeTruthy();
  });

  it("tells the viewer the graph was unreachable when candidates come back null", async () => {
    mockCandidates.mockResolvedValueOnce(null);
    const { findByText } = render(() => <CloseFriendsPage />);
    expect(await findByText(/Couldn't load your connections/)).toBeTruthy();
  });

  it("clicking Add on a connection calls addCloseFriend with the profile ID", async () => {
    mockCandidates.mockResolvedValueOnce([
      { profileId: "usr_carol", handle: "carol", displayName: "Carol", avatarUrl: null },
    ]);
    const { findByText, getByText } = render(() => <CloseFriendsPage />);
    await findByText("Carol");
    fireEvent.click(getByText("Add"));
    await waitFor(() => {
      expect(mockAdd).toHaveBeenCalledWith("usr_carol");
      expect(mockToastSuccess).toHaveBeenCalled();
    });
  });

  it("draws both lists again after a connection is added", async () => {
    mockList.mockResolvedValueOnce([]).mockResolvedValueOnce([carol]);
    mockCandidates.mockResolvedValueOnce([carol]).mockResolvedValueOnce([carol, dave]);
    const { findByText, getByRole, getByText } = render(() => <CloseFriendsPage />);
    await findByText("Carol");
    fireEvent.click(getByText("Add"));

    await waitFor(() => {
      expect(section(getByRole, "Your close friends").queryByText("Carol")).not.toBeNull();
      expect(section(getByRole, "Add from your connections").queryByText("Dave")).not.toBeNull();
    });
    expect(section(getByRole, "Add from your connections").queryByText("Carol")).toBeNull();
  });

  it("draws the close friends again after one is removed", async () => {
    mockList.mockResolvedValueOnce([bob]).mockResolvedValueOnce([]);
    mockCandidates.mockResolvedValueOnce([bob]);
    const { findByText, getByRole, getByText } = render(() => <CloseFriendsPage />);
    await findByText("Bob");
    fireEvent.click(getByText("Remove"));

    await waitFor(() => {
      expect(
        section(getByRole, "Your close friends").queryByText(/No close friends yet/),
      ).not.toBeNull();
    });
    expect(section(getByRole, "Your close friends").queryByText("Bob")).toBeNull();
    expect(section(getByRole, "Add from your connections").queryByText("Bob")).not.toBeNull();
  });

  it("toasts not_a_connection error when addCloseFriend rejects", async () => {
    mockAdd.mockResolvedValueOnce({ ok: false, error: "not_a_connection" });
    mockCandidates.mockResolvedValueOnce([
      { profileId: "usr_carol", handle: "carol", displayName: "Carol", avatarUrl: null },
    ]);
    const { findByText, getByText } = render(() => <CloseFriendsPage />);
    await findByText("Carol");
    fireEvent.click(getByText("Add"));
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(expect.stringMatching(/connections/));
    });
  });

  it("clicking Remove on a close friend calls removeCloseFriend", async () => {
    mockList.mockResolvedValueOnce([
      { profileId: "usr_bob", handle: "bob", displayName: "Bob", avatarUrl: null },
    ]);
    const { findByText, getByText } = render(() => <CloseFriendsPage />);
    await findByText("Bob");
    fireEvent.click(getByText("Remove"));
    await waitFor(() => {
      expect(mockRemove).toHaveBeenCalledWith("usr_bob");
      expect(mockToastSuccess).toHaveBeenCalled();
    });
  });
});
