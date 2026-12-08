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
  it("keeps Send for the couple when the listing read fails, and shows no line", async () => {
    const EnquireDialog = await importComponent();
    answer(
      () => json({ error: "Internal error" }, 500),
      () => json({ error: "unauthorized" }, 401),
    );
    render(() => <EnquireDialog {...baseProps} open={true} />);
    await waitFor(() =>
      expect(authFetch).toHaveBeenCalledWith(
        DETAIL_URL,
        expect.objectContaining({ method: "POST" }),
      ),
    );
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "Hello" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /send/i })).toBeEnabled());
    expect(screen.queryByText(/replies by email/i)).not.toBeInTheDocument();
  });

  it("disables Send, with no email line, for a vendor that cannot take an enquiry", async () => {
    const EnquireDialog = await importComponent();
    answer(
      () => json({ listing: { id: "dv_1", repliesByEmail: false, canReceive: false } }),
      () => json({ error: "vendor_cannot_receive" }, 409),
    );
    render(() => <EnquireDialog {...baseProps} open={true} />);
    expect(await screen.findByText("Blue Roses can't take enquiries yet.")).toBeInTheDocument();
    fireEvent.input(screen.getByRole("textbox"), { target: { value: "Hello" } });
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
    expect(screen.queryByText(/replies by email/i)).not.toBeInTheDocument();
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
