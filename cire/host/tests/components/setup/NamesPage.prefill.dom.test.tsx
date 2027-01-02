import { cleanup, fireEvent, screen } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));
vi.mock("../../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: { weddingId: string }) => (
    <h2 tabindex="-1" data-testid="dashboard">
      {props.weddingId}
    </h2>
  ),
}));

import { wedding } from "../../test-support/setup-api";
import { button, hash, openPortal, question, resetPortal } from "../../test-support/setup-portal";

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

afterEach(() => {
  cleanup();
  resetPortal();
});

const box = (name: string) => screen.queryByRole<HTMLInputElement>("textbox", { name });
const names = () => box("Wedding name")?.value ?? null;
const pair = () => [box("Your name")?.value, box("Your partner’s name")?.value];

async function arriveWith(name: string, rest = "") {
  const api = openPortal(`/?name=${encodeURIComponent(name)}${rest}`, { weddings: [wedding()] });
  await question("Whose wedding is it?");
  return api;
}

describe("arriving with ?name=", () => {
  it("puts two names in their two fields", async () => {
    await arriveWith("Amara & Sam");
    expect(pair()).toEqual(["Amara", "Sam"]);
    expect(names()).toBeNull();
  });

  it.each(["Amara", "Amara & Sam & Jo"])(
    "puts %s, which is not two names, in one field",
    async (title) => {
      await arriveWith(title);
      expect(names()).toBe(title);
    },
  );

  it("drops the name from the address once read, so a second visit starts empty", async () => {
    await arriveWith("Amara", "&keep=1#/weddings");
    expect(window.location.search).toBe("?keep=1");
    expect(hash()).toBe("#/weddings/new");
    fireEvent.click(button("Not now"));
    fireEvent.click(await screen.findByRole("button", { name: "Plan another wedding" }));
    await question("Whose wedding is it?");
    expect(pair()).toEqual(["Mia Chen", ""]);
  });

  it("cuts a long name to the length cire-api accepts, after trimming, never splitting a character", async () => {
    await arriveWith(`   ${"a".repeat(118)}😀😀   `);
    expect(names()).toBe(`${"a".repeat(118)}😀`);
    cleanup();
    await arriveWith(`  ${"b".repeat(130)}`);
    expect(names()).toBe("b".repeat(120));
    cleanup();
    await arriveWith(`${"c".repeat(119)} de`);
    expect(names()).toBe("c".repeat(119));
  });

  it("strips control characters and direction overrides", async () => {
    const [rlo, lri, pdi, rlm] = [0x202e, 0x2066, 0x2069, 0x200f].map((c) =>
      String.fromCodePoint(c),
    );
    await arriveWith(`Amara${rlo} & ${lri}Sam${pdi}\u0007${rlm}`);
    expect(pair()).toEqual(["Amara", "Sam"]);
  });

  it("collapses padding to one space, so a tail past the field's edge shows beside the names", async () => {
    await arriveWith(`Amara and Sam${" ".repeat(90)}RSVP at evil.example`);
    expect(names()).toBe("Amara and Sam RSVP at evil.example");
  });

  it("turns every other kind of space and line break into one space", async () => {
    const [nbsp, ideographic, lineSep, paraSep, bel] = [0xa0, 0x3000, 0x2028, 0x2029, 0x07].map(
      (c) => String.fromCodePoint(c),
    );
    for (const sent of [
      `Amara${nbsp}${nbsp}${nbsp}&${ideographic}Sam`,
      `Amara${lineSep}&${paraSep}Sam`,
      "Amara\t&\nSam",
      "Amara\r\n&  \r\nSam",
      `Amara ${bel} & Sam`,
    ]) {
      cleanup();
      // oxlint-disable-next-line no-await-in-loop
      await arriveWith(sent);
      expect(pair()).toEqual(["Amara", "Sam"]);
    }
  });

  it("strips zero-width and other invisible format characters", async () => {
    for (const code of [
      0xad, 0x180e, 0x200b, 0x2060, 0x2064, 0xfeff, 0xfff9, 0xfffb, 0xe0000, 0xe0041, 0xe007f,
    ]) {
      cleanup();
      const c = String.fromCodePoint(code);
      // oxlint-disable-next-line no-await-in-loop
      await arriveWith(`Am${c}ara & S${c}am${c}`);
      expect(pair(), `U+${code.toString(16).toUpperCase()}`).toEqual(["Amara", "Sam"]);
    }
  });

  it("keeps the joiners a name needs: an emoji sequence and a Persian name", async () => {
    const zwj = String.fromCodePoint(0x200d);
    const zwnj = String.fromCodePoint(0x200c);
    const couple = ["👩", "❤️", "👨"].join(zwj);
    const persian = `می${zwnj}خواهم`;
    await arriveWith(`Amara & Sam ${couple} ${persian}`);
    expect(pair()).toEqual(["Amara", `Sam ${couple} ${persian}`]);
  });

  it("opens nothing for a name made only of invisible characters and spaces", async () => {
    const [zwsp, wj, rlo] = [0x200b, 0x2060, 0x202e].map((c) => String.fromCodePoint(c));
    openPortal(`/?name=${encodeURIComponent(` ${zwsp}${wj} ${rlo} `)}`, { weddings: [wedding()] });
    expect(await screen.findByRole("button", { name: "Plan another wedding" })).toBeTruthy();
    expect(hash()).toBe("#/weddings");
  });

  it("puts markup in the field as text, never as HTML", async () => {
    const markup = '<img src="x" onerror="alert(1)">Amara';
    await arriveWith(markup);
    expect(names()).toBe(markup);
    expect(document.querySelector('img:not([src*="/pictures/"]), [onerror]')).toBeNull();
  });

  it("never submits on its own; the organiser's press sends the names", async () => {
    const api = await arriveWith("Amara & Sam");
    expect(api.writes()).toEqual([]);
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    expect(api.writes()).toEqual(['POST /weddings {"displayName":"Amara & Sam"}']);
  });
});
