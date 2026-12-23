import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import RsvpChangesCard from "../../src/components/RsvpChangesCard";
import { createRsvpChanges } from "../../src/lib/rsvp-changes";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const saves: { body: unknown; answer: (res: Response) => void }[] = [];

function Harness() {
  const [changes, setChanges] = createRsvpChanges(authFetch, () => "wed_a");
  return (
    <RsvpChangesCard
      weddingId="wed_a"
      changes={changes}
      setChanges={setChanges}
      onNavigate={() => {}}
    />
  );
}

async function mount(): Promise<HTMLInputElement> {
  authFetch.mockImplementation((_url: string, init?: RequestInit) =>
    init?.method === "PUT"
      ? new Promise<Response>((answer) => {
          saves.push({ body: JSON.parse(String(init.body)), answer });
        })
      : Promise.resolve(
          json({
            households: 0,
            truncated: false,
            items: [],
            digest: { available: true, enabled: false },
          }),
        ),
  );
  render(() => <Harness />);
  return screen.findByRole<HTMLInputElement>("switch", { name: "Email me a daily summary" });
}

afterEach(() => {
  cleanup();
  saves.length = 0;
  authFetch.mockReset();
});

it.each([
  ["lands", 200, true],
  ["fails", 500, false],
])(
  "keeps keyboard focus on the summary switch through a save that %s, and sends one save at a time",
  async (_label, status, on) => {
    const control = await mount();
    await userEvent.tab();
    expect(document.activeElement).toBe(control);

    await userEvent.keyboard(" ");
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].body).toEqual({ enabled: true });
    expect(control.checked).toBe(true);
    expect(control.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(control);

    await userEvent.keyboard(" ");
    expect(saves).toHaveLength(1);
    expect(control.checked).toBe(true);

    saves[0].answer(json({ enabled: true }, status));
    await waitFor(() => expect(control.hasAttribute("aria-busy")).toBe(false));
    expect(control.checked).toBe(on);
    expect(document.activeElement).toBe(control);

    await userEvent.keyboard(" ");
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1].body).toEqual({ enabled: !on });
  },
);
