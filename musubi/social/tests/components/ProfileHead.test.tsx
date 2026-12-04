// @vitest-environment happy-dom
import { AuthContext } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProfileHead } from "../../src/components/ProfileHead";
import { switchToProfile } from "../../src/lib/profile-switch";

/**
 * Settings → Profile's display-name edit, at the answers the end-to-end flow
 * never meets: a refusal says what failed in the field's line, with the copy
 * map's sentence and never the server's text, keeps what was typed and raises
 * no toast; a name the page can tell is wrong is not sent; and with no listed
 * profile to start from, there is nothing to edit (DESIGN.md §Layout,
 * Settings' profile head; §Empty states and failed loads, A failed action).
 */

interface Profile {
  id: string;
  handle: string;
  email: string;
  displayName: string | null;
  avatarUrl: null;
}

const ADA: Profile = {
  id: "usr_ada000000001",
  handle: "ada",
  email: "ada@example.com",
  displayName: "Ada Lovelace",
  avatarUrl: null,
};

const updateProfile = vi.fn();
const refetchProfiles = vi.fn(() => Promise.resolve());

/** Every field of the context; this file's component reads the two rename ones. */
function authValue() {
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  const never = () => new Promise<never>(() => {});
  return {
    session: resource({ accessToken: "t", idToken: null, expiresAt: 0, scopes: [] }),
    profiles: resource([ADA]),
    maxProfiles: () => 5,
    profilesError: () => undefined,
    refetchProfiles,
    activeProfileId: () => ADA.id,
    pendingDeletion: () => false,
    renewSession: never,
    logout: never,
    adoptSession: never,
    refreshHeldSession: never,
    switchProfile: never,
    createProfile: never,
    updateProfile,
    deleteProfile: never,
    authFetch: never,
  };
}

function renderHead(profile: Profile | null) {
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Resource stand-ins are not Solid's
    <AuthContext.Provider value={authValue() as any}>
      <ProfileHead profile={profile} handle="ada" />
    </AuthContext.Provider>
  ));
}

/** A failure as `@osn/client`'s profile calls raise it, with text the server sent. */
const refusal = (status: number, code: string) =>
  Object.assign(new Error("PLANTED server text"), { status, code });

const field = () => screen.getByRole("textbox", { name: "Display name" }) as HTMLInputElement;

async function openAndType(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Edit display name" }));
  fireEvent.input(field(), { target: { value: name } });
}

beforeEach(() => {
  updateProfile.mockReset();
  refetchProfiles.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("<ProfileHead /> refusals", () => {
  it.each([
    [
      500,
      "internal_error",
      "Couldn't save your display name. Something went wrong on our side. Try again.",
    ],
    [
      429,
      "rate_limited",
      "Couldn't save your display name. Too many attempts. Wait a while, then try again.",
    ],
    [
      400,
      "invalid_request",
      "Couldn't save your display name. Check the details you entered and try again.",
    ],
  ])(
    "at %i says so under the field, keeps what was typed, and raises no toast",
    async (status, code, line) => {
      const success = vi.spyOn(toast, "success");
      const error = vi.spyOn(toast, "error");
      updateProfile.mockRejectedValue(refusal(status, code));
      renderHead(ADA);
      await openAndType("Ada King");

      fireEvent.submit(field().closest("form")!);

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(`Error: ${line}`);
      expect(document.body.textContent).not.toContain("PLANTED");
      expect(field().value).toBe("Ada King");
      expect(field().getAttribute("aria-describedby")).toBe(alert.id);
      expect(success).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      // Only a 400 can mean the profile has gone: then the list is read again.
      expect(refetchProfiles).toHaveBeenCalledTimes(status === 400 ? 1 : 0);
    },
  );

  it("sends nothing for a name still over the limit, and says how long it may be", async () => {
    renderHead({ ...ADA, displayName: "A".repeat(112) });
    await openAndType(`${"B".repeat(101)}  `);

    fireEvent.submit(field().closest("form")!);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Error: Use 100 characters or fewer.");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it("sends nothing for a name unchanged once trimmed, and closes the field", async () => {
    renderHead(ADA);
    await openAndType("  Ada Lovelace ");

    fireEvent.submit(field().closest("form")!);

    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull());
    expect(updateProfile).not.toHaveBeenCalled();
  });

  // A field opened with no name to start from would clear the name on Save.
  it("offers no edit while the account's list does not hold the profile in use", () => {
    renderHead(null);
    expect(screen.queryByRole("button", { name: "Edit display name" })).toBeNull();
  });
});

describe("<ProfileHead /> while editing", () => {
  const editName = () => screen.getByRole("button", { name: "Edit display name" });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("opens on the name, selected, and holds Cancel and the field while Save runs", async () => {
    let land!: (profile: Profile) => void;
    updateProfile.mockReturnValue(new Promise((resolve) => (land = resolve)));
    renderHead(ADA);

    fireEvent.click(editName());
    await tick();
    expect(document.activeElement).toBe(field());
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, ADA.displayName!.length]);

    fireEvent.input(field(), { target: { value: "Ada King" } });
    fireEvent.submit(field().closest("form")!);
    const save = await screen.findByRole("button", { name: "Saving…" });
    expect(save.getAttribute("aria-busy")).toBe("true");
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(field().readOnly).toBe(true);

    land({ ...ADA, displayName: "Ada King" });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(editName()));
  });

  it("closes on Cancel and on Escape, sending nothing, with focus back on Edit name", async () => {
    renderHead(ADA);

    fireEvent.click(editName());
    fireEvent.input(field(), { target: { value: "Not kept" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(editName()));

    fireEvent.click(editName());
    fireEvent.input(field(), { target: { value: "Not kept either" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull();

    expect(updateProfile).not.toHaveBeenCalled();
  });

  // A switch moves the profile in use; a rename started then would name the
  // profile being left.
  it("holds Edit name while a profile switch runs", async () => {
    renderHead(ADA);
    let finish!: () => void;
    const switching = switchToProfile(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ profile: ADA });
        }),
      ADA,
    );
    await waitFor(() => expect((editName() as HTMLButtonElement).disabled).toBe(true));
    finish();
    await switching;
    expect((editName() as HTMLButtonElement).disabled).toBe(false);
  });
});
