import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import type { WeddingSummary } from "../../src/components/CreateWeddingForm";
import WeddingList from "../../src/components/WeddingList";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const ONE: WeddingSummary[] = [
  {
    id: "wed_a",
    slug: "alice-bob",
    displayName: "Alice & Bob",
    role: "owner",
    entitlements: [],
    guestCap: 100,
  },
];

function arriveAt(search: string) {
  window.history.replaceState(null, "", `/${search}`);
}

function renderList(weddings: WeddingSummary[] = ONE) {
  return render(() => <WeddingList weddings={weddings} onSelect={vi.fn()} onCreated={vi.fn()} />);
}

function nameField(): HTMLInputElement | null {
  return screen.queryByRole("textbox", { name: "Wedding name" }) as HTMLInputElement | null;
}

describe("WeddingList, arriving with ?name=", () => {
  beforeEach(() => arriveAt(""));
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    arriveAt("");
  });

  it("opens the create form with the names in the field, for an organiser who has weddings", () => {
    arriveAt("?name=Amara%20%26%20Sam");
    renderList();
    expect(nameField()?.value).toBe("Amara & Sam");
  });

  it("keeps the form closed when there is no name, as before", () => {
    renderList();
    expect(nameField()).toBeNull();
    expect(screen.getByRole("button", { name: /Create a wedding/i })).toBeTruthy();
  });

  it("drops the name from the address once read, so a second visit starts empty", () => {
    arriveAt("?name=Amara%20%26%20Sam&keep=1#/weddings");
    const first = renderList();
    expect(new URLSearchParams(window.location.search).has("name")).toBe(false);
    expect(window.location.search).toBe("?keep=1");
    expect(window.location.hash).toBe("#/weddings");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: /Create a wedding/i }));
    expect(nameField()?.value).toBe("");
    first.unmount();

    renderList();
    expect(nameField()).toBeNull();
  });

  it("cuts a long name to the length cire-api accepts, after trimming, never splitting a character", () => {
    const long = `${"a".repeat(118)}😀😀`;
    arriveAt(`?name=${encodeURIComponent(`   ${long}   `)}`);
    renderList();
    expect(nameField()?.value).toBe(`${"a".repeat(118)}😀`);

    cleanup();
    arriveAt(`?name=${encodeURIComponent(`  ${"b".repeat(130)}`)}`);
    renderList();
    expect(nameField()?.value).toBe("b".repeat(120));

    cleanup();
    arriveAt(`?name=${encodeURIComponent(`${"c".repeat(119)} de`)}`);
    renderList();
    expect(nameField()?.value).toBe("c".repeat(119));
  });

  it("strips control characters and direction overrides, for an organiser with no weddings yet", () => {
    const [rlo, lri, pdi, rlm] = [0x202e, 0x2066, 0x2069, 0x200f].map((c) =>
      String.fromCodePoint(c),
    );
    arriveAt(`?name=${encodeURIComponent(`Amara${rlo} & ${lri}Sam${pdi}\u0007${rlm}`)}`);
    renderList([]);
    expect(nameField()?.value).toBe("Amara & Sam");

    cleanup();
    arriveAt(`?name=${encodeURIComponent(`${rlo}\u0007 ${rlm}`)}`);
    renderList();
    expect(nameField()).toBeNull();
  });

  it("collapses padding to one space, so a tail past the field's edge shows beside the names", () => {
    arriveAt(`?name=${encodeURIComponent(`Amara & Sam${" ".repeat(90)}RSVP at evil.example`)}`);
    renderList();
    expect(nameField()?.value).toBe("Amara & Sam RSVP at evil.example");
  });

  it("turns every other kind of space and line break into one space", () => {
    const [nbsp, ideographic, lineSep, paraSep, bel] = [0xa0, 0x3000, 0x2028, 0x2029, 0x07].map(
      (c) => String.fromCodePoint(c),
    );
    const cases: Array<[string, string]> = [
      [`Amara${nbsp}${nbsp}${nbsp}&${ideographic}Sam`, "Amara & Sam"],
      [`Amara${lineSep}&${paraSep}Sam`, "Amara & Sam"],
      ["Amara\t&\nSam", "Amara & Sam"],
      ["Amara\r\n&  \r\nSam", "Amara & Sam"],
      [`Amara ${bel} & Sam`, "Amara & Sam"],
    ];
    for (const [sent, shown] of cases) {
      cleanup();
      arriveAt(`?name=${encodeURIComponent(sent)}`);
      renderList();
      expect(nameField()?.value).toBe(shown);
    }
  });

  it("strips zero-width and other invisible format characters", () => {
    const invisible = [
      0xad, 0x180e, 0x200b, 0x2060, 0x2064, 0xfeff, 0xfff9, 0xfffb, 0xe0000, 0xe0041, 0xe007f,
    ];
    for (const code of invisible) {
      cleanup();
      const c = String.fromCodePoint(code);
      arriveAt(`?name=${encodeURIComponent(`Am${c}ara & S${c}am${c}`)}`);
      renderList();
      expect(nameField()?.value, `U+${code.toString(16).toUpperCase()}`).toBe("Amara & Sam");
    }
  });

  it("keeps the joiners a name needs: an emoji sequence and a Persian name", () => {
    const zwj = String.fromCodePoint(0x200d);
    const zwnj = String.fromCodePoint(0x200c);
    const couple = ["👩", "❤️", "👨"].join(zwj);
    const persian = `می${zwnj}خواهم`;
    arriveAt(`?name=${encodeURIComponent(`Amara & Sam ${couple} ${persian}`)}`);
    renderList();
    expect(nameField()?.value).toBe(`Amara & Sam ${couple} ${persian}`);
  });

  it("opens nothing for a name made only of invisible characters and spaces", () => {
    const [zwsp, wj, bom] = [0x200b, 0x2060, 0xfeff].map((c) => String.fromCodePoint(c));
    arriveAt(`?name=${encodeURIComponent(` ${zwsp}${wj} ${bom}${zwsp} `)}`);
    renderList();
    expect(nameField()).toBeNull();
  });

  it("puts markup in the field as text, never as HTML", () => {
    const markup = '<img src="x" onerror="alert(1)">Amara';
    arriveAt(`?name=${encodeURIComponent(markup)}`);
    const { container } = renderList();
    expect(nameField()?.value).toBe(markup);
    expect(container.querySelector("img")).toBeNull();
  });

  it("never submits on its own; the organiser's press sends the prefilled name", async () => {
    authFetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          wedding: { id: "wed_new", slug: "amara-sam-abc123", displayName: "Amara & Sam" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );
    arriveAt("?name=Amara%20%26%20Sam");
    renderList();
    await Promise.resolve();
    expect(authFetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Create wedding/i }));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
    const [, init] = authFetchMock.mock.calls[0]!;
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse(String((init as RequestInit).body)).displayName).toBe("Amara & Sam");

    await waitFor(() => expect(nameField()).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Create a wedding/i }));
    expect(nameField()?.value).toBe("");
  });
});
