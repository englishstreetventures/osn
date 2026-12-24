import { describe, expect, it } from "vitest";

import {
  type DashboardRoute,
  DEFAULT_MODULE,
  defaultSub,
  isDotSegment,
  isModule,
  isSubOf,
  LIST_ROUTE,
  MODULES,
  parseRoute,
  serializeRoute,
} from "../../src/lib/dashboard-route";

describe("dashboard-route", () => {
  describe("parseRoute", () => {
    it("parses the wedding list", () => {
      expect(parseRoute("#/weddings")).toEqual(LIST_ROUTE);
    });

    it("parses a wedding with the default module + sub", () => {
      expect(parseRoute("#/w/wed_1")).toEqual({
        view: "weddings",
        weddingId: "wed_1",
        module: DEFAULT_MODULE,
        sub: defaultSub(DEFAULT_MODULE),
      });
    });

    it("parses a wedding + a specific module (default sub)", () => {
      expect(parseRoute("#/w/wed_1/guests")).toEqual({
        view: "weddings",
        weddingId: "wed_1",
        module: "guests",
        sub: defaultSub("guests"),
      });
    });

    it("parses a wedding + module + sub", () => {
      expect(parseRoute("#/w/wed_1/guests/rsvps")).toEqual({
        view: "weddings",
        weddingId: "wed_1",
        module: "guests",
        sub: "rsvps",
      });
    });

    it("parses every known module to its default sub", () => {
      for (const module of MODULES) {
        const r = parseRoute(`#/w/wed_1/${module}`);
        expect(r.module).toBe(module);
        expect(r.sub).toBe(defaultSub(module));
      }
    });

    it("parses the security view", () => {
      expect(parseRoute("#/security")).toEqual({
        view: "security",
        weddingId: null,
        module: DEFAULT_MODULE,
        sub: defaultSub(DEFAULT_MODULE),
      });
    });

    it("parses the remove-data view, with no code", () => {
      expect(parseRoute("#/remove-data")).toEqual({
        view: "remove-data",
        weddingId: null,
        module: DEFAULT_MODULE,
        sub: defaultSub(DEFAULT_MODULE),
      });
    });

    it("reads the code Musubi sends a person back with, before the path is split", () => {
      expect(parseRoute("#/remove-data?code=abc_DEF-123")).toEqual({
        view: "remove-data",
        weddingId: null,
        module: DEFAULT_MODULE,
        sub: defaultSub(DEFAULT_MODULE),
        code: "abc_DEF-123",
      });
      expect(parseRoute("#/remove-data/?code=abc")).toMatchObject({
        view: "remove-data",
        code: "abc",
      });
    });

    it("drops a code that is empty, or is not one osn-api makes", () => {
      for (const hash of [
        "#/remove-data?code=",
        "#/remove-data?code=a%3Fb",
        "#/remove-data?code=a?b",
      ]) {
        expect({ hash, route: parseRoute(hash) }).toEqual({
          hash,
          route: {
            view: "remove-data",
            weddingId: null,
            module: DEFAULT_MODULE,
            sub: defaultSub(DEFAULT_MODULE),
          },
        });
      }
    });

    it("ignores a query on any other view", () => {
      expect(parseRoute("#/security?code=abc")).toEqual(parseRoute("#/security"));
      expect(parseRoute("#/w/wed_1/settings/export?code=abc")).toEqual(
        parseRoute("#/w/wed_1/settings/export"),
      );
    });

    it("decodes a wedding id with reserved characters", () => {
      expect(parseRoute("#/w/wed%2F1/invite")).toEqual({
        view: "weddings",
        weddingId: "wed/1",
        module: "invite",
        sub: defaultSub("invite"),
      });
    });

    it("falls back to the list for an empty / bare hash", () => {
      expect(parseRoute("")).toEqual(LIST_ROUTE);
      expect(parseRoute("#")).toEqual(LIST_ROUTE);
      expect(parseRoute("#/")).toEqual(LIST_ROUTE);
    });

    it("falls back to the list for an unknown top segment", () => {
      expect(parseRoute("#/nonsense/x/y")).toEqual(LIST_ROUTE);
    });

    it("falls back to the list when a wedding id is missing", () => {
      expect(parseRoute("#/w/")).toEqual(LIST_ROUTE);
      expect(parseRoute("#/w")).toEqual(LIST_ROUTE);
    });

    it("falls an unknown module back to the default module (keeps the wedding)", () => {
      expect(parseRoute("#/w/wed_1/bogus")).toEqual({
        view: "weddings",
        weddingId: "wed_1",
        module: DEFAULT_MODULE,
        sub: defaultSub(DEFAULT_MODULE),
      });
    });

    it("falls an unknown sub back to the module's default sub (keeps the module)", () => {
      expect(parseRoute("#/w/wed_1/invite/bogus")).toEqual({
        view: "weddings",
        weddingId: "wed_1",
        module: "invite",
        sub: defaultSub("invite"),
      });
    });

    describe("the retired `schedule` module id", () => {
      for (const hash of ["#/w/wed_1/schedule", "#/w/wed_1/schedule/edit"]) {
        it(`degrades ${hash} to the default module rather than aliasing it`, () => {
          expect(parseRoute(hash)).toEqual({
            view: "weddings",
            weddingId: "wed_1",
            module: DEFAULT_MODULE,
            sub: defaultSub(DEFAULT_MODULE),
          });
        });
      }

      it("still resolves the module the rename produced", () => {
        expect(parseRoute("#/w/wed_1/events/edit")).toEqual({
          view: "weddings",
          weddingId: "wed_1",
          module: "events",
          sub: "edit",
        });
      });
    });

    describe("legacy pre-IA aliases (kept for one release)", () => {
      const cases: Array<[string, { module: string; sub: string }]> = [
        ["events", { module: "events", sub: "list" }],
        ["guests", { module: "guests", sub: "list" }],
        ["rsvps", { module: "guests", sub: "rsvps" }],
        ["invite", { module: "invite", sub: "template" }],
        ["codes", { module: "invite", sub: "codes" }],
        ["hosts", { module: "settings", sub: "hosts" }],
        ["settings", { module: "settings", sub: "wedding" }],
      ];
      for (const [tab, expected] of cases) {
        it(`aliases #/weddings/wed_1/${tab} → ${expected.module}/${expected.sub}`, () => {
          expect(parseRoute(`#/weddings/wed_1/${tab}`)).toEqual({
            view: "weddings",
            weddingId: "wed_1",
            module: expected.module,
            sub: expected.sub,
          });
        });
      }

      it("lands a bare #/weddings/:id on the default module", () => {
        expect(parseRoute("#/weddings/wed_1")).toEqual({
          view: "weddings",
          weddingId: "wed_1",
          module: DEFAULT_MODULE,
          sub: defaultSub(DEFAULT_MODULE),
        });
      });

      it.each([
        "constructor",
        "__proto__",
        "toString",
        "valueOf",
        "hasOwnProperty",
        "%5F%5Fproto%5F%5F",
      ])("lands #/weddings/w/%s on the wedding's default module", (tab) => {
        expect(parseRoute(`#/weddings/w/${tab}`)).toEqual({
          view: "weddings",
          weddingId: "w",
          module: DEFAULT_MODULE,
          sub: defaultSub(DEFAULT_MODULE),
        });
      });

      it("still resolves the legacy bare #security hash", () => {
        expect(parseRoute("#security")).toEqual({
          view: "security",
          weddingId: null,
          module: DEFAULT_MODULE,
          sub: defaultSub(DEFAULT_MODULE),
        });
      });
    });
  });

  describe("serializeRoute", () => {
    it("serialises the list", () => {
      expect(serializeRoute(LIST_ROUTE)).toBe("#/weddings");
    });

    it("omits the default module + sub for a short, canonical wedding link", () => {
      expect(
        serializeRoute({
          view: "weddings",
          weddingId: "wed_1",
          module: DEFAULT_MODULE,
          sub: defaultSub(DEFAULT_MODULE),
        }),
      ).toBe("#/w/wed_1");
    });

    it("appends a non-default module on its default sub", () => {
      expect(
        serializeRoute({ view: "weddings", weddingId: "wed_1", module: "guests", sub: "list" }),
      ).toBe("#/w/wed_1/guests");
    });

    it("appends module + sub for a non-default sub", () => {
      expect(
        serializeRoute({ view: "weddings", weddingId: "wed_1", module: "guests", sub: "rsvps" }),
      ).toBe("#/w/wed_1/guests/rsvps");
    });

    it("serialises security", () => {
      expect(
        serializeRoute({
          view: "security",
          weddingId: null,
          module: DEFAULT_MODULE,
          sub: defaultSub(DEFAULT_MODULE),
        }),
      ).toBe("#/security");
    });

    it("encodes a wedding id with reserved characters", () => {
      expect(
        serializeRoute({ view: "weddings", weddingId: "wed/1", module: "invite", sub: "template" }),
      ).toBe("#/w/wed%2F1/invite");
    });
  });

  describe("round-trip", () => {
    const routes: DashboardRoute[] = [
      LIST_ROUTE,
      { view: "weddings", weddingId: "wed_1", module: "overview", sub: "index" },
      { view: "weddings", weddingId: "wed_1", module: "events", sub: "list" },
      { view: "weddings", weddingId: "wed_1", module: "events", sub: "edit" },
      { view: "weddings", weddingId: "wed_1", module: "guests", sub: "list" },
      { view: "weddings", weddingId: "wed_1", module: "guests", sub: "rsvps" },
      { view: "weddings", weddingId: "wed_1", module: "invite", sub: "template" },
      { view: "weddings", weddingId: "wed_1", module: "invite", sub: "style" },
      { view: "weddings", weddingId: "wed_1", module: "invite", sub: "content" },
      { view: "weddings", weddingId: "wed_1", module: "invite", sub: "codes" },
      { view: "weddings", weddingId: "wed_1", module: "settings", sub: "wedding" },
      { view: "weddings", weddingId: "wed_1", module: "settings", sub: "hosts" },
      { view: "weddings", weddingId: "wed_1", module: "settings", sub: "export" },
      { view: "weddings", weddingId: "wed/with spaces", module: "guests", sub: "rsvps" },
      {
        view: "security",
        weddingId: null,
        module: DEFAULT_MODULE,
        sub: defaultSub(DEFAULT_MODULE),
      },
      {
        view: "remove-data",
        weddingId: null,
        module: DEFAULT_MODULE,
        sub: defaultSub(DEFAULT_MODULE),
      },
    ];

    it("serialises the remove-data view without its code, which the screen has kept", () => {
      expect(serializeRoute(parseRoute("#/remove-data?code=abc"))).toBe("#/remove-data");
    });

    it("parse(serialize(route)) === route for every producible route", () => {
      for (const route of routes) {
        expect(parseRoute(serializeRoute(route))).toEqual(route);
      }
    });
  });

  describe("isModule / isSubOf", () => {
    it("accepts the known modules and rejects everything else", () => {
      for (const module of MODULES) expect(isModule(module)).toBe(true);
      expect(isModule("weddings")).toBe(false);
      expect(isModule("")).toBe(false);
      expect(isModule("OVERVIEW")).toBe(false);
    });

    it("validates a sub against its module", () => {
      expect(isSubOf("guests", "list")).toBe(true);
      expect(isSubOf("guests", "rsvps")).toBe(true);
      expect(isSubOf("guests", "codes")).toBe(false);
      expect(isSubOf("invite", "codes")).toBe(true);
      expect(isSubOf("overview", "index")).toBe(true);
      expect(isSubOf("seating", "list")).toBe(true);
      expect(isSubOf("seating", "floor")).toBe(true);
      expect(isSubOf("seating", "index")).toBe(false);
    });

    it("opens Seating on List, keeps Floor in the address, and reads the old index as List", () => {
      expect(parseRoute("#/w/wed_1/seating").sub).toBe("list");
      expect(parseRoute("#/w/wed_1/seating/floor").sub).toBe("floor");
      expect(parseRoute("#/w/wed_1/seating/index").sub).toBe("list");
      expect(
        serializeRoute({ view: "weddings", weddingId: "wed_1", module: "seating", sub: "list" }),
      ).toBe("#/w/wed_1/seating");
      expect(
        serializeRoute({ view: "weddings", weddingId: "wed_1", module: "seating", sub: "floor" }),
      ).toBe("#/w/wed_1/seating/floor");
    });
  });
});

describe("a dot-segment wedding id", () => {
  it.each(["#/w/..", "#/w/%2E%2E/guests", "#/w/./budget", "#/weddings/../rsvps", "#/weddings/%2e"])(
    "%s opens the wedding list",
    (hash) => {
      expect(parseRoute(hash)).toEqual(LIST_ROUTE);
    },
  );

  it("still allows ids that merely contain dots", () => {
    expect(parseRoute("#/w/wed.1/guests").weddingId).toBe("wed.1");
    expect(parseRoute("#/w/...").weddingId).toBe("...");
  });

  it("isDotSegment matches exactly . and ..", () => {
    expect([".", "..", "...", "%2e", "a.", ""].map(isDotSegment)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("the RSVP page's event", () => {
  const rsvps = (pageEvent?: string): DashboardRoute => ({
    view: "weddings",
    weddingId: "wed_1",
    module: "guests",
    sub: "rsvps",
    ...(pageEvent === undefined ? {} : { pageEvent }),
  });

  it("parses the event from #/w/<id>/guests/rsvps/<event>", () => {
    expect(parseRoute("#/w/wed_1/guests/rsvps/evt_2")).toEqual(rsvps("evt_2"));
  });

  it("round-trips the event, percent-encoding an id with reserved characters", () => {
    expect(serializeRoute(rsvps("evt_2"))).toBe("#/w/wed_1/guests/rsvps/evt_2");
    expect(serializeRoute(rsvps("evt/2 b"))).toBe("#/w/wed_1/guests/rsvps/evt%2F2%20b");
    for (const id of ["evt_2", "evt/2 b"]) {
      expect(parseRoute(serializeRoute(rsvps(id)))).toEqual(rsvps(id));
    }
  });

  it("ignores a fifth segment on any other page", () => {
    expect(parseRoute("#/w/wed_1/guests/list/evt_2")).toEqual({
      view: "weddings",
      weddingId: "wed_1",
      module: "guests",
      sub: "list",
    });
    expect(parseRoute("#/w/wed_1/guests/bogus/evt_2")).toEqual({
      view: "weddings",
      weddingId: "wed_1",
      module: "guests",
      sub: "list",
    });
  });

  it.each(["..", ".", "%2E%2E"])("drops a dot-segment event (%s) and stays on the page", (seg) => {
    expect(parseRoute(`#/w/wed_1/guests/rsvps/${seg}`)).toEqual(rsvps());
  });

  it("writes no event onto a route that is not the RSVP page", () => {
    expect(
      serializeRoute({
        view: "weddings",
        weddingId: "wed_1",
        module: "guests",
        sub: "list",
        pageEvent: "evt_2",
      }),
    ).toBe("#/w/wed_1/guests");
  });

  it("leaves the RSVP page's address as it was when no event is named", () => {
    expect(serializeRoute(rsvps())).toBe("#/w/wed_1/guests/rsvps");
    expect(parseRoute("#/w/wed_1/guests/rsvps")).toEqual(rsvps());
  });

  it("names the Questions page's event the same way, dot segments and all", () => {
    const route: DashboardRoute = { ...rsvps("evt_2"), sub: "questions" } as DashboardRoute;
    expect(parseRoute("#/w/wed_1/guests/questions/evt_2")).toEqual(route);
    expect(serializeRoute(route)).toBe("#/w/wed_1/guests/questions/evt_2");
    expect(parseRoute("#/w/wed_1/guests/questions/%2E%2E")).toEqual({
      ...rsvps(),
      sub: "questions",
    });
  });
});

describe("setup's address", () => {
  const LIST = { view: "weddings", weddingId: null, module: "overview", sub: "index" };
  const OPEN = { view: "weddings", weddingId: "wed_1", module: "overview", sub: "index" };

  it("reads a new wedding's as the list with setup at the names", () => {
    expect(parseRoute("#/weddings/new")).toEqual({ ...LIST, setup: "names" });
    expect(serializeRoute(parseRoute("#/weddings/new"))).toBe("#/weddings/new");
  });

  it.each(["names", "partner", "country", "month", "size", "plan"])(
    "reads a wedding's %s page as its Overview with that page of setup",
    (page) => {
      const address = `#/w/wed_1/setup/${page}`;
      expect(parseRoute(address)).toEqual({ ...OPEN, setup: page });
      expect(serializeRoute(parseRoute(address))).toBe(address);
    },
  );

  it.each(["#/w/wed_1/setup", "#/w/wed_1/setup/stationery"])(
    "reads %s, which names no page, as the last one, so the page reached shows",
    (address) => {
      expect(parseRoute(address)).toEqual({ ...OPEN, setup: "plan" });
    },
  );

  it("keeps an id that needs escaping, and refuses one of dots", () => {
    expect(serializeRoute(parseRoute("#/w/we%2Fd/setup/size"))).toBe("#/w/we%2Fd/setup/size");
    expect(parseRoute("#/w/../setup/size")).toEqual(LIST);
  });
});
