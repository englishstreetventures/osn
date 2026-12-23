import { afterEach, describe, expect, test } from "bun:test";

import {
  guest,
  GUEST_MANIFEST,
  type GuestOptions,
  HTML,
  line,
  PACK_SHEETS,
  put,
  removeRoots,
  run,
} from "./fixtures/first-load-build";

afterEach(removeRoots);

const GALA_LAZY = "src/packs/gala/FaqSection.tsx";
const galaLazy = { file: "_astro/lazy.js", src: GALA_LAZY };

async function errorsOf(options: GuestOptions) {
  const { out, exitCode } = await run(guest(options), "guest");
  return { exitCode, errors: out.split("\n").filter((text) => text.startsWith("::error::")) };
}

describe("an invite reaches its own frame's files and no other's", () => {
  test("passes when each frame reaches only its own lazy file", async () => {
    const gala = "src/packs/gala/InviteHeader.tsx";
    const manifest = {
      ...GUEST_MANIFEST,
      [gala]: { ...GUEST_MANIFEST[gala]!, dynamicImports: [GALA_LAZY] },
      [GALA_LAZY]: galaLazy,
    };
    expect(await errorsOf({ manifest })).toEqual({ exitCode: 0, errors: [] });
  });

  test("refuses another frame's lazy file", async () => {
    const page = "src/packs/page.tsx";
    const manifest = {
      ...GUEST_MANIFEST,
      [page]: {
        ...GUEST_MANIFEST[page]!,
        dynamicImports: [...(GUEST_MANIFEST[page]!.dynamicImports ?? []), GALA_LAZY],
      },
      [GALA_LAZY]: galaLazy,
    };
    const { exitCode, errors } = await errorsOf({ manifest });
    expect(exitCode).toBe(1);
    expect(errors).toEqual([
      expect.stringMatching(/basic-invite \[classic\] can load another frame's .*gala\/FaqSection/),
      expect.stringMatching(
        /premium-invite \[classic\] can load another frame's .*gala\/FaqSection/,
      ),
    ]);
  });

  test("refuses another frame's lazy file behind a lazy file", async () => {
    const manifest = {
      ...GUEST_MANIFEST,
      "src/lazy.tsx": { ...GUEST_MANIFEST["src/lazy.tsx"]!, dynamicImports: [GALA_LAZY] },
      [GALA_LAZY]: galaLazy,
    };
    const { exitCode, errors } = await errorsOf({ manifest });
    expect(exitCode).toBe(1);
    expect(errors.join("\n")).toMatch(/basic-invite \[classic\] can load another frame's .*gala/);
    expect(errors.join("\n")).not.toContain("[gala]");
  });

  test("refuses another frame's lazy file behind a chunk every page imports", async () => {
    const manifest = {
      ...GUEST_MANIFEST,
      _shared: { ...GUEST_MANIFEST._shared!, dynamicImports: [GALA_LAZY] },
      [GALA_LAZY]: galaLazy,
    };
    const { exitCode, errors } = await errorsOf({ manifest });
    expect(exitCode).toBe(1);
    expect(errors.join("\n")).toMatch(/basic-invite \[classic\] can load another frame's .*gala/);
  });
});

describe("a page built ahead of any request belongs to no frame", () => {
  test("refuses a frame's stylesheet on it", async () => {
    const root = guest();
    const html = `<html><head>${HTML.sheet.replace("%PACK%", "gala")}</head></html>`;
    put(root, "guest/dist/client/privacy/index.html", html);
    const { out, exitCode } = await run(root, "guest");
    expect(exitCode).toBe(1);
    expect(out).toMatch(
      /::error::.*\/privacy\/ links a stylesheet for gala, and belongs to no frame/,
    );
  });
});

describe("an invite links its own frame's stylesheet", () => {
  test.each([
    ["quoted", '[data-unlock-pack="gala"]{--y:2px}'],
    ["single-quoted", "[data-unlock-pack='gala']{--y:2px}"],
    ["unquoted", "[data-unlock-pack=gala]{--y:2px}"],
  ])("refuses another frame's %s block beside its own", async (_name, block) => {
    const { exitCode, errors } = await errorsOf({
      packSheets: { classic: PACK_SHEETS.classic + block },
    });
    expect(exitCode).toBe(1);
    expect(errors.join("\n")).toMatch(
      /basic-invite \[classic\] links a stylesheet for classic, gala, not classic alone/,
    );
    expect(errors.join("\n")).not.toContain("[gala]");
  });

  test("refuses a stylesheet with no block of its own", async () => {
    const { exitCode, errors } = await errorsOf({ packSheets: { gala: ".a{color:red}" } });
    expect(exitCode).toBe(1);
    expect(errors.join("\n")).toMatch(
      /basic-invite \[gala\] links a stylesheet for no frame, not gala alone/,
    );
  });
});

describe("a gift list links its wedding's own stylesheet", () => {
  test("reports the gift list for every frame, and with no invite", async () => {
    const { out, exitCode } = await run(guest(), "guest");
    expect(exitCode).toBe(0);
    for (const label of ["classic", "gala", "no invite"]) {
      expect(line(out, `guest gift-list [${label}]`)).toContain("first load");
    }
  });

  test("refuses the second frame's gift list on the first frame's stylesheet", async () => {
    const { exitCode, errors } = await errorsOf({ giftPack: '"classic"' });
    expect(exitCode).toBe(1);
    expect(errors).toEqual([
      expect.stringMatching(/gift-list \[gala\] links a stylesheet for classic, not gala alone/),
    ]);
  });

  test("refuses a gift list with no invite on any stylesheet but classic's", async () => {
    const { exitCode, errors } = await errorsOf({ giftPack: 'invite ? pack : "gala"' });
    expect(exitCode).toBe(1);
    expect(errors).toEqual([
      expect.stringMatching(
        /gift-list \[no invite\] links a stylesheet for gala, not classic alone/,
      ),
    ]);
  });
});

test("refuses a not-found page that links a frame's stylesheet", async () => {
  const sheet = HTML.sheet.replace("%PACK%", "gala");
  const { exitCode, errors } = await errorsOf({
    missing: `<html><head>${sheet}</head><body>missing</body></html>`,
  });
  expect(exitCode).toBe(1);
  expect(errors).toEqual([
    expect.stringMatching(/not-found links a stylesheet for gala, and belongs to no frame/),
  ]);
});
