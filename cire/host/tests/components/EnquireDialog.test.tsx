// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authFetch = vi.fn();

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch }),
}));

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    apiUrl: (path: string) => `https://api.test${path}`,
    redirectToLogin: vi.fn(),
  };
});

vi.mock("../../src/lib/enquiries-store", () => ({
  upsertCachedEnquiry: vi.fn(),
}));

beforeEach(() => {
  authFetch.mockReset();
});

afterEach(() => {
  cleanup();
});

async function importComponent() {
  const { default: EnquireDialog } = await import("../../src/components/EnquireDialog");
  return EnquireDialog;
}

const baseProps = {
  weddingId: "wed_1",
  directoryVendorId: "dv_1",
  category: "florals",
  vendorName: "Blue Roses",
  onClose: vi.fn(),
};

const DETAIL_URL = "https://api.test/api/organiser/weddings/wed_1/directory/dv_1/reach";

/** Answers the composer's read of the listing with `detail`, and every other call with `other`. */
function answer(detail: () => Response, other: () => Response) {
  authFetch.mockImplementation((url: string) =>
    Promise.resolve(url === DETAIL_URL ? detail() : other()),
  );
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("EnquireDialog", () => {
  it.each([
    ["answers 500", () => Promise.resolve(json({ error: "Internal error" }, 500))],
    ["cannot connect", () => Promise.reject(new TypeError("Failed to fetch"))],
  ] as const)(
    "keeps Send for the couple, with no line, once a listing read that %s has settled",
    async (_label, read) => {
      const EnquireDialog = await importComponent();
      let settled = false;
      authFetch.mockImplementation((url: string) => {
        if (url !== DETAIL_URL) return Promise.resolve(json({ error: "unauthorized" }, 401));
        const answer = read();
        void answer.then(
          () => (settled = true),
          () => (settled = true),
        );
        return answer;
      });
      render(() => <EnquireDialog {...baseProps} open={true} />);
      await waitFor(() => expect(settled).toBe(true));
      // Let the dialog take the read's answer before asking.
      await Promise.resolve();
      fireEvent.input(screen.getByRole("textbox"), { target: { value: "Hello" } });
      expect(screen.getByRole("textbox")).toBeEnabled();
      expect(screen.getByRole("button", { name: /send/i })).toBeEnabled();
      expect(screen.queryByText(/replies by email/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/can't take enquiries/i)).not.toBeInTheDocument();
    },
  );

  it("turns off the message box and Send for a vendor that cannot take an enquiry, and says why", async () => {
    const EnquireDialog = await importComponent();
    answer(
      () => json({ listing: { id: "dv_1", repliesByEmail: false, canReceive: false } }),
      () => json({ error: "vendor_cannot_receive" }, 409),
    );
    render(() => <EnquireDialog {...baseProps} open={true} />);
    expect(
      await screen.findByText(
        "This vendor can't take enquiries yet: their listing has no email address.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
    expect(screen.queryByText(/replies by email/i)).not.toBeInTheDocument();
  });

  it("drops its read of the listing when it closes before the read answers", async () => {
    const EnquireDialog = await importComponent();
    let signal: AbortSignal | undefined;
    authFetch.mockImplementation((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const { unmount } = render(() => <EnquireDialog {...baseProps} open={true} />);
    await waitFor(() => expect(signal).toBeDefined());
    expect(signal!.aborted).toBe(false);
    unmount();
    expect(signal!.aborted).toBe(true);
  });

  it("on 401 error calls redirectToLogin", async () => {
    const EnquireDialog = await importComponent();
    const { redirectToLogin } = await import("../../src/lib/api");
    const onClose = vi.fn();

    answer(
      () => json({ listing: { id: "dv_1", repliesByEmail: false, canReceive: true } }),
      () => json({ error: "unauthorized" }, 401),
    );

    render(() => <EnquireDialog {...baseProps} open={true} onClose={onClose} />);
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });
});
