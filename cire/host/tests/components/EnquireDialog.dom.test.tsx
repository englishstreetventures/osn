import { AuthExpiredError } from "@shared/rp-auth";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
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

const { haptic } = vi.hoisted(() => ({ haptic: vi.fn() }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic }));

beforeEach(() => {
  authFetch.mockReset();
  haptic.mockReset();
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

function answer(detail: () => Response, other: () => Response) {
  authFetch.mockImplementation((url: string) =>
    Promise.resolve(url === DETAIL_URL ? detail() : other()),
  );
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function afterLateAnswer(res: Response, land: (res: Response) => void) {
  const read = res.json.bind(res);
  const parsed = new Promise<void>((done) => {
    res.json = () => read().finally(done);
  });
  land(res);
  await parsed;
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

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
        const reply = read();
        void reply.then(
          () => (settled = true),
          () => (settled = true),
        );
        return reply;
      });
      render(() => <EnquireDialog {...baseProps} open={true} />);
      await waitFor(() => expect(settled).toBe(true));
      await Promise.resolve();
      fireEvent.input(screen.getByRole("textbox"), { target: { value: "Hello" } });
      expect(screen.getByRole("textbox")).toBeEnabled();
      expect(screen.getByRole("button", { name: /send/i })).toBeEnabled();
      expect(screen.queryByText(/replies by email/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/can't take enquiries/i)).not.toBeInTheDocument();
    },
  );

  it("says who can read a first message, and ties that to the box", async () => {
    const EnquireDialog = await importComponent();
    authFetch.mockImplementation(() => new Promise(() => {}));
    render(() => <EnquireDialog {...baseProps} open={true} />);
    const note =
      "Enquiries aren't end-to-end encrypted. Cire can read these messages to keep the marketplace safe — please don't share passwords or card details.";
    const audience = "Everyone at this vendor can read your message, and we may email them a copy.";
    const box = screen.getByRole("textbox", { name: "Your message" });
    expect(box.compareDocumentPosition(screen.getByText(note))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    expect(box.compareDocumentPosition(screen.getByText(audience))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(box).toHaveAccessibleDescription(`${audience} ${note}`);
  });

  it("says nothing of who reads a message while none can be written", async () => {
    const EnquireDialog = await importComponent();
    answer(
      () => json({ listing: { id: "dv_1", repliesByEmail: false, canReceive: false } }),
      () => json({}),
    );
    render(() => <EnquireDialog {...baseProps} open={true} />);
    await screen.findByText(/can't take enquiries/);
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(
      screen.queryByText(
        "Everyone at this vendor can read your message, and we may email them a copy.",
      ),
    ).not.toBeInTheDocument();
  });

  it("takes no longer a message than the API does", async () => {
    const EnquireDialog = await importComponent();
    authFetch.mockImplementation(() => new Promise(() => {}));
    render(() => <EnquireDialog {...baseProps} open={true} />);
    expect(screen.getByRole("textbox", { name: "Your message" })).toHaveAttribute(
      "maxlength",
      "8000",
    );
  });

  it("buzzes once for a Cancel, not again when the dialog finishes closing", async () => {
    const EnquireDialog = await importComponent();
    authFetch.mockImplementation(() => new Promise(() => {}));
    const [open, setOpen] = createSignal(true);
    const onClose = vi.fn(() => setOpen(false));
    render(() => <EnquireDialog {...baseProps} open={open()} onClose={onClose} />);
    const dialog = document.querySelector("dialog")!;
    const closed = new Promise((resolve) =>
      dialog.addEventListener("close", resolve, { once: true }),
    );

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    await closed;

    expect(dialog.open).toBe(false);
    expect(haptic.mock.calls).toEqual([["dismiss"]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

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

  it("keeps the next vendor's answer when the last vendor's read lands after it", async () => {
    const EnquireDialog = await importComponent();
    let landFirst: (res: Response) => void = () => {};
    authFetch.mockImplementation((url: string) => {
      if (url === DETAIL_URL) return new Promise<Response>((resolve) => (landFirst = resolve));
      return Promise.resolve(
        json({ listing: { id: "dv_2", repliesByEmail: false, canReceive: false } }),
      );
    });
    const [vendor, setVendor] = createSignal("dv_1");
    render(() => <EnquireDialog {...baseProps} directoryVendorId={vendor()} open={true} />);
    await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(1));

    setVendor("dv_2");
    const refusal = "This vendor can't take enquiries yet: their listing has no email address.";
    expect(await screen.findByText(refusal)).toBeInTheDocument();

    await afterLateAnswer(
      json({ listing: { id: "dv_1", repliesByEmail: false, canReceive: true } }),
      landFirst,
    );
    expect(screen.getByText(refusal)).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  it.each([
    ["has expired", () => Promise.reject(new AuthExpiredError())],
    ["is refused", () => Promise.resolve(json({ error: "unauthorized" }, 401))],
  ] as const)(
    "sends an organiser whose session %s to sign in from a first message, with no toast",
    async (_label, send) => {
      const EnquireDialog = await importComponent();
      const { redirectToLogin } = await import("../../src/lib/api");
      vi.mocked(redirectToLogin).mockClear();
      vi.mocked(toast.error).mockClear();
      const onClose = vi.fn();
      authFetch.mockImplementation((url: string) =>
        url === DETAIL_URL
          ? Promise.resolve(
              json({ listing: { id: "dv_1", repliesByEmail: false, canReceive: true } }),
            )
          : send(),
      );

      render(() => <EnquireDialog {...baseProps} open={true} onClose={onClose} />);
      fireEvent.input(screen.getByRole("textbox"), { target: { value: "Hello" } });
      fireEvent.click(screen.getByRole("button", { name: /send/i }));

      await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
      expect(toast.error).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    },
  );
});
