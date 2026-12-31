import { AuthProvider } from "@shared/rp-auth/solid";
import type { JSX } from "@solidjs/web";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import OrgPicker from "../../src/components/OrgPicker";
import { OSN_ACCOUNT_URL } from "../../src/lib/osn";
import * as store from "../../src/lib/vendor-store";

const authFetch = vi.fn();

vi.mock("@shared/rp-auth/solid", () => ({
  AuthProvider: (props: { children: JSX.Element }) => props.children,
  useAuth: () => ({ authFetch }),
}));

const org = (id: string, name: string) => ({
  id,
  handle: name.toLowerCase(),
  name,
  description: null,
  avatarUrl: null,
  ownerId: "p",
  createdAt: "",
  updatedAt: "",
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderPicker = (onPick = vi.fn()) =>
  render(() => (
    <AuthProvider config={{ apiBase: "http://localhost:8787" }}>
      <OrgPicker onPick={onPick} />
    </AuthProvider>
  ));

describe("OrgPicker", () => {
  it("lists the caller's organisations and picks one on click", async () => {
    vi.spyOn(store, "listMyOrgs").mockResolvedValue([org("o1", "Acme"), org("o2", "Bloom")]);
    const onPick = vi.fn();
    renderPicker(onPick);
    await waitFor(() => expect(screen.getByText("Acme")).toBeInTheDocument());
    fireEvent.click(screen.getByText("Bloom"));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "o2" }));
  });

  it("shows only that it is loading until the list comes, then the list alone", async () => {
    let answer: (orgs: ReturnType<typeof org>[]) => void = () => {};
    vi.spyOn(store, "listMyOrgs").mockReturnValue(
      new Promise((resolve) => (answer = resolve)) as ReturnType<typeof store.listMyOrgs>,
    );
    renderPicker();

    expect(await screen.findByText("Loading your organisations…")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/no organisations yet/i)).not.toBeInTheDocument();

    answer([org("o1", "Acme"), org("o2", "Bloom")]);
    await waitFor(() => expect(screen.getByRole("button", { name: /Acme/ })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Bloom/ })).toBeInTheDocument();
    expect(screen.queryByText("Loading your organisations…")).not.toBeInTheDocument();
    expect(screen.queryByText(/no organisations yet/i)).not.toBeInTheDocument();
  });

  it("shows a friendly error message when listMyOrgs rejects, and nothing else", async () => {
    vi.spyOn(store, "listMyOrgs").mockRejectedValue(new Error("Network error"));
    renderPicker();
    await waitFor(() =>
      expect(screen.getByText("Something went wrong. Please try again.")).toBeInTheDocument(),
    );
    expect(screen.queryByText(/no organisations yet/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Your organisations")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText("Loading your organisations…")).not.toBeInTheDocument();
  });

  it("shows a specific friendly message for known error codes", async () => {
    vi.spyOn(store, "listMyOrgs").mockRejectedValue(new Error("not_org_member"));
    renderPicker();
    await waitFor(() =>
      expect(screen.getByText("You don't have access to that organisation.")).toBeInTheDocument(),
    );
  });

  it("shows the OSN empty-state (no create form) when the caller has no organisations", async () => {
    vi.spyOn(store, "listMyOrgs").mockResolvedValue([]);
    renderPicker();
    await waitFor(() => expect(screen.getByText(/no organisations yet/i)).toBeInTheDocument());
    expect(
      screen.getByText(
        "Vendors publish through a Musubi organisation, and your main profile, the one Cire uses, isn't in one. Switch to it in Musubi and create one, then come back here to publish your listing.",
      ),
    ).toBeInTheDocument();

    const out = screen.getByRole("link", { name: /^Create one in Musubi/ });
    expect(out).toHaveAttribute("href", `${OSN_ACCOUNT_URL}/organisations`);
    expect(out).toHaveAttribute("rel", expect.stringContaining("noopener"));

    expect(screen.queryByLabelText(/handle/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create organisation/i })).not.toBeInTheDocument();
  });
});
