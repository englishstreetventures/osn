import { flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";

import { createListingPhotos, type ListingPhotos } from "../../src/lib/listing-photos";
import { AnswerLostError, type ListingPhoto } from "../../src/lib/vendor-store";

const MB = 1024 * 1024;
const CHANGED = "Someone else at your organisation changed the photos.";
const FULL = "You can have 12 photos. Remove one to add another.";
const NOT_ORDERED = "Couldn't save the new order. It has been put back.";
const NOT_STORABLE =
  "That description has characters we can't store, so it has been put back. Please type it again.";
const NOT_DESCRIBED = "Couldn't save that description. It has been put back.";
const NOT_REMOVED = "Couldn't remove photo 2. It is still on your listing.";
const NOT_ADDED = "We couldn't add “a.jpg” just now. Please try again shortly.";
const UNSURE_ORDERED = "We can't tell whether the new order was saved. Reload the page to see.";
const UNSURE_DESCRIBED =
  "We can't tell whether that description was saved. Reload the page to see.";
const UNSURE_REMOVED = "We can't tell whether photo 2 was removed. Reload the page to see.";
const UNSURE_ADDED = "We can't tell whether “a.jpg” was added. Reload the page to see.";

interface Asked {
  route: string;
  headers: Headers;
  body: unknown;
  answer: (status: number, body: unknown) => Promise<void>;
  drop: () => Promise<void>;
}

const photo = (id: string, altText = ""): ListingPhoto => ({ id, altText });
const some = (count: number) => Array.from({ length: count }, (_, at) => photo(`p${at}`));
const three = [photo("a"), photo("b"), photo("c")];
const file = (name: string, size = 1, type = "image/jpeg") =>
  new File([new Uint8Array(size)], name, { type });

const type = (store: ListingPhotos, id: string, words: string) => {
  store.type(id, words);
  flush();
};

const settle = async () => {
  await new Promise((done) => setTimeout(done, 0));
  flush();
};

function setup(photos: readonly ListingPhoto[] = three, news: string | null = null) {
  const asked: Asked[] = [];
  const authFetch = (input: RequestInfo | URL, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      const path = new URL(String(input), "https://api.test").pathname.split("/listing").at(-1);
      asked.push({
        route: `${init.method ?? "GET"} ${path}`,
        headers: new Headers(init.headers),
        body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
        answer: async (status, body) => {
          resolve(Response.json(body, { status }));
          await settle();
        },
        drop: async () => {
          reject(new TypeError("Failed to fetch"));
          await settle();
        },
      });
    });
  const store = createListingPhotos({
    authFetch,
    orgId: "org_fern",
    listingId: "dv_fern",
    photos,
    news,
    before: undefined,
  });
  const next = async (route: string) => {
    await vi.waitFor(() => expect(asked[0]?.route).toBe(route));
    return asked.shift()!;
  };
  return { store, asked, next };
}

const ids = (store: ListingPhotos) => store.photos().map(({ id }) => id);
const reads = (photos: readonly ListingPhoto[] | undefined, id = "dv_fern") => ({
  listing: { id, photos },
  canEdit: true,
});

describe("before anything is changed", () => {
  it("waits for nothing, has nothing to say and may have reached no other listing", () => {
    const { store, asked } = setup();
    expect(store.waiting()).toBe(0);
    expect(store.problems()).toEqual([]);
    expect(store.takeUnsaid()).toBeNull();
    expect(store.stray()).toBeNull();
    expect(asked).toEqual([]);
  });

  it.each<[string, (store: ListingPhotos) => unknown]>([
    ["a pick", (store) => store.add([file("a.jpg")])],
    ["a move", (store) => store.move(0, 1)],
    ["a removal", (store) => store.remove("a")],
  ])("lets go of what a colleague did once the vendor starts %s", (_, start) => {
    const { store } = setup(three, CHANGED);
    expect(store.news()).toBe(CHANGED);
    void start(store);
    flush();
    expect(store.news()).toBeNull();
  });

  it("does nothing for a pick of no files", async () => {
    const { store, asked } = setup(three, CHANGED);
    expect(await store.add([])).toBe(0);
    flush();
    expect(store.news()).toBe(CHANGED);
    expect(asked).toEqual([]);
  });
});

describe("a pick", () => {
  it("is done once every file has landed, and may have reached no other listing", async () => {
    const { store, next } = setup([]);
    const added = store.add([file("a.jpg", 5 * MB), file("b", 1, "")]);
    const first = await next("POST /photos");
    expect(first.headers.get("content-type")).toBe("image/jpeg");
    expect(store.stray()).not.toBeNull();
    await first.answer(201, { photos: [photo("a")] });
    const second = await next("POST /photos");
    expect(second.headers.get("content-type")).toBe("application/octet-stream");
    await second.answer(201, { photos: [photo("a"), photo("b")] });
    expect(await added).toBe(2);
    expect(ids(store)).toEqual(["a", "b"]);
    expect(store.problems()).toEqual([]);
    expect(store.stray()).toBeNull();
  });

  it.each<[string, number, unknown]>([
    ["a fault", 500, { error: "Internal error" }],
    ["an answer with no photos", 201, {}],
    ["an empty answer", 201, null],
  ])("says to try a file again after %s, and is not done", async (_, status, body) => {
    const { store, next } = setup();
    const claimWaits = vi.fn();
    store.tell({ ended: vi.fn(), claimWaits });
    const added = store.add([file("a.jpg")]);
    await (await next("POST /photos")).answer(status, body);
    await (await next("GET ")).answer(200, reads(three));
    expect(await added).toBe(0);
    expect(store.problems()).toEqual([
      "We couldn't add “a.jpg” just now. Please try again shortly.",
    ]);
    expect(ids(store)).toEqual(["a", "b", "c"]);
    expect(claimWaits).not.toHaveBeenCalled();
  });

  it("that is stopped names three files and counts the rest", async () => {
    const { store, next } = setup();
    void store.add(["a", "b", "c", "d", "e"].map((name) => file(name)));
    await (await next("POST /photos")).answer(429, { error: "Too many requests" });
    expect(store.problems()).toEqual([
      "Too many requests. Wait a minute, then try again.",
      "“a”, “b”, “c” and 2 more weren't added.",
    ]);
    expect(store.waiting()).toBe(0);
  });

  it("that is stopped leaves the next one's files to be sent", async () => {
    const { store, next } = setup();
    void store.add([file("a")]);
    const later = store.add([file("b")]);
    await (await next("POST /photos")).answer(429, { error: "Too many requests" });
    await (await next("POST /photos")).answer(201, { photos: [...three, photo("d")] });
    expect(await later).toBe(1);
    expect(store.problems().at(-1)).toBe("“a” wasn't added.");
  });

  it("takes the files there is room for beside those on their way", async () => {
    const { store, asked, next } = setup(some(10));
    void store.add([file("a")]);
    void store.add([file("b"), file("c"), file("d")]);
    flush();
    expect(store.waiting()).toBe(2);
    expect(store.problems()).toEqual([FULL, "“c” and “d” weren't added."]);
    await (await next("POST /photos")).answer(201, { photos: some(11) });
    await (await next("POST /photos")).answer(201, { photos: some(12) });
    expect(asked).toEqual([]);
  });

  it("that fills the listing exactly leaves nothing out", async () => {
    const { store } = setup(some(10));
    void store.add([file("a"), file("b")]);
    flush();
    expect(store.problems()).toEqual([]);
    expect(store.waiting()).toBe(2);
  });

  it("refused for a full listing reads no photos again when all twelve are known", async () => {
    const { store, asked, next } = setup(some(2));
    type(store, "p0", "The barn");
    void store.describe(photo("p0"));
    const added = store.add([file("a")]);
    await (await next("PATCH /photos/p0")).answer(200, { photos: some(12) });
    await (await next("POST /photos")).answer(409, { error: "photo_limit" });
    expect(await added).toBe(0);
    expect(asked).toEqual([]);
    expect(store.problems()).toEqual([FULL, "“a” wasn't added."]);
  });

  it("refused for a claim that waits stops with nobody on screen to tell", async () => {
    const { store, next } = setup();
    const added = store.add([file("a")]);
    await (await next("POST /photos")).answer(409, { error: "listing_awaiting_confirmation" });
    expect(await added).toBe(0);
  });
});

describe("photos a colleague changed", () => {
  const refuseMove = async (built: ReturnType<typeof setup>) => {
    const moved = built.store.move(0, 2);
    const asked = await built.next("PUT /photos");
    expect(asked.headers.get("content-type")).toBe("application/json");
    await asked.answer(409, { error: "photos_changed" });
    return { moved, read: await built.next("GET ") };
  };

  it("are read again, as none from an API that names none", async () => {
    const built = setup();
    const { moved, read } = await refuseMove(built);
    await read.answer(200, reads(undefined));
    expect(await moved).toBe(false);
    expect(built.store.photos()).toEqual([]);
    expect(built.store.news()).toBe(`${CHANGED} Here they are now.`);
  });

  it.each<[string, unknown]>([
    ["none", { listing: null, canEdit: true }],
    ["another listing", reads([photo("x")], "dv_anew")],
  ])("end the listing when the organisation now has %s", async (_, body) => {
    const built = setup();
    const ended = vi.fn();
    built.store.tell({ ended, claimWaits: vi.fn() });
    const { moved, read } = await refuseMove(built);
    await read.answer(200, body);
    expect(await moved).toBe(false);
    expect(ended).toHaveBeenCalledExactlyOnceWith("gone");
    expect(ids(built.store)).not.toContain("x");
    expect(built.store.news()).toBeNull();
    expect(built.store.problems()).toEqual([]);
  });

  it("ask for a reload when they cannot be read, until they can", async () => {
    const built = setup();
    type(built.store, "b", "The table");
    const { read } = await refuseMove(built);
    void built.store.describe(photo("b"));
    void built.store.remove("c");
    await read.answer(500, { error: "Internal error" });
    expect(built.store.news()).toBeNull();
    await (await built.next("PATCH /photos/b")).answer(500, { error: "Internal error" });
    await (await built.next("GET ")).answer(500, { error: "Internal error" });
    expect(built.store.problems()).toEqual([
      `${CHANGED} Reload the page to see them.`,
      UNSURE_DESCRIBED,
    ]);
    await (await built.next("DELETE /photos/c")).answer(404, { error: "photo_not_found" });
    await (await built.next("GET ")).answer(200, reads([photo("a"), photo("b")]));
    expect(built.store.problems()).toEqual([UNSURE_DESCRIBED]);
    expect(built.store.news()).toBe("The photos had changed. Here they are now.");
  });

  it("drop an order that was still waiting", async () => {
    const { store, asked, next } = setup();
    type(store, "b", "The table");
    void store.describe(photo("b"));
    const moved = store.move(0, 2);
    await (await next("PATCH /photos/b")).answer(404, { error: "photo_not_found" });
    await (await next("GET ")).answer(200, reads([photo("c"), photo("a")]));
    expect(await moved).toBe(false);
    expect(asked).toEqual([]);
    expect(ids(store)).toEqual(["c", "a"]);
  });
});

describe("an order", () => {
  it("that fails is put back and said, with nothing beside it", async () => {
    const { store, next } = setup();
    const claimWaits = vi.fn();
    store.tell({ ended: vi.fn(), claimWaits });
    const moved = store.move(0, 2);
    flush();
    expect(ids(store)).toEqual(["b", "c", "a"]);
    await (await next("PUT /photos")).answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads(three));
    expect(await moved).toBe(false);
    expect(ids(store)).toEqual(["a", "b", "c"]);
    expect(store.problems()).toEqual([NOT_ORDERED]);
    expect(claimWaits).not.toHaveBeenCalled();
  });

  it("that fails says nothing once a newer one is chosen, and the newest is sent once", async () => {
    const { store, asked, next } = setup();
    void store.move(0, 2);
    const first = await next("PUT /photos");
    const second = store.move(0, 1);
    const third = store.move(2, 0);
    await first.answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads(three));
    expect(store.problems()).toEqual([]);
    expect(ids(store)).toEqual(["a", "c", "b"]);
    const last = await next("PUT /photos");
    expect(last.body).toEqual({ photoIds: ["a", "c", "b"] });
    await last.answer(200, { photos: [photo("a"), photo("c"), photo("b")] });
    expect(await Promise.all([second, third])).toEqual([true, true]);
    expect(asked).toEqual([]);
  });

  it("refused for a claim that waits puts it back with nobody on screen to tell", async () => {
    const { store, next } = setup();
    const moved = store.move(0, 2);
    await (await next("PUT /photos")).answer(409, { error: "listing_awaiting_confirmation" });
    expect(await moved).toBe(false);
  });
});

describe("a description", () => {
  it("nobody typed, or that says what is saved, is not sent and is let go of", async () => {
    const { store, asked, next } = setup();
    expect(await store.describe(photo("a", "The barn"))).toBe(true);
    type(store, "a", " The barn ");
    expect(await store.describe(photo("a", "The barn"))).toBe(true);
    flush();
    expect(store.words(photo("a", "The barn at noon"))).toBe("The barn at noon");
    expect(asked).toEqual([]);

    type(store, "a", "The barn at dusk");
    void store.describe(photo("a", "The barn"));
    expect((await next("PATCH /photos/a")).body).toEqual({ altText: "The barn at dusk" });
  });

  it("typed on while the last one is saved stays in its field", async () => {
    const { store, next } = setup();
    type(store, "a", "The barn");
    void store.describe(photo("a"));
    const saving = await next("PATCH /photos/a");
    type(store, "a", "The barn at noon");
    await saving.answer(200, { photos: [photo("a", "The barn"), photo("b"), photo("c")] });
    expect(store.words(store.photos()[0]!)).toBe("The barn at noon");
  });

  it("that failed is sent again when it is typed again", async () => {
    const { store, next } = setup();
    for (const status of [500, 200]) {
      type(store, "a", "The barn");
      const saved = store.describe(photo("a"));
      // oxlint-disable-next-line no-await-in-loop
      const asked = await next("PATCH /photos/a");
      // oxlint-disable-next-line no-await-in-loop
      await asked.answer(status, { photos: [photo("a", "The barn"), photo("b"), photo("c")] });
      // oxlint-disable-next-line no-await-in-loop
      if (status === 500) await (await next("GET ")).answer(200, reads(three));
      // oxlint-disable-next-line no-await-in-loop
      expect(await saved).toBe(status === 200);
    }
  });

  it("left twice while an older one is saved is sent once", async () => {
    const { store, asked, next } = setup();
    type(store, "a", "The barn");
    void store.describe(photo("a"));
    const older = await next("PATCH /photos/a");
    type(store, "a", "The barn at noon");
    const once = store.describe(photo("a"));
    await older.answer(200, { photos: [photo("a", "The barn"), photo("b"), photo("c")] });
    const newer = await next("PATCH /photos/a");
    const twice = store.describe(photo("a", "The barn"));
    await newer.answer(200, { photos: [photo("a", "The barn at noon"), photo("b"), photo("c")] });
    expect(await Promise.all([once, twice])).toEqual([true, true]);
    expect(asked).toEqual([]);
  });

  it("with a character that cannot be seen is not sent, and says so until the next change", async () => {
    const { store, asked, next } = setup();
    type(store, "a", "The\u200B barn");
    expect(await store.describe(photo("a", "The table"))).toBe(false);
    flush();
    expect(asked).toEqual([]);
    expect(store.problems()).toEqual([NOT_STORABLE]);
    expect(store.words(photo("a", "The table"))).toBe("The table");

    type(store, "a", "The barn");
    void store.describe(photo("a", "The table"));
    flush();
    expect(store.problems()).toEqual([]);
    expect((await next("PATCH /photos/a")).body).toEqual({ altText: "The barn" });
  });

  it("with a character that cannot be seen stays said when the one before it is saved", async () => {
    const { store, next } = setup();
    type(store, "a", "The barn");
    void store.describe(photo("a"));
    const saving = await next("PATCH /photos/a");
    type(store, "a", "The\tbarn");
    expect(await store.describe(photo("a"))).toBe(false);
    await saving.answer(200, { photos: [photo("a", "The barn"), photo("b"), photo("c")] });
    expect(store.problems()).toEqual([NOT_STORABLE]);
    expect(store.words(store.photos()[0]!)).toBe("The barn");
  });

  it("that failed stays said when another photo's is saved behind it", async () => {
    const { store, next } = setup();
    type(store, "a", "The barn");
    type(store, "b", "The table");
    void store.describe(photo("a"));
    void store.describe(photo("b"));
    await (await next("PATCH /photos/a")).answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads(three));
    await (await next("PATCH /photos/b")).answer(200, { photos: three });
    expect(store.problems()).toEqual([NOT_DESCRIBED]);
  });
});

describe("a removal", () => {
  it("that fails names the photo's place, and stays said when another is removed", async () => {
    const { store, next } = setup();
    const kept = store.remove("b");
    const gone = store.remove("c");
    flush();
    expect(store.removing()).toBe("c");
    await (await next("DELETE /photos/b")).answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads(three));
    await (await next("DELETE /photos/c")).answer(200, { photos: [photo("a"), photo("b")] });
    expect(await Promise.all([kept, gone])).toEqual([false, true]);
    flush();
    expect(store.removing()).toBeNull();
    expect(store.problems()).toEqual([NOT_REMOVED]);
  });
});

describe("the photos another request answered with", () => {
  it("are taken when none changed since, and not when one did or may", async () => {
    const { store, next } = setup([]);
    void store.add([file("a")]);
    await (await next("POST /photos")).answer(201, { photos: [photo("a")] });
    const idle = store.mark();
    store.take([photo("b")], idle);
    flush();
    expect(ids(store)).toEqual(["b"]);

    const { store: busy, next: then } = setup([]);
    void busy.add([file("a")]);
    await (await then("POST /photos")).answer(201, { photos: [photo("a")] });
    const before = busy.mark();
    void busy.remove("a");
    const during = busy.mark();
    busy.take([photo("x")], before);
    await (await then("DELETE /photos/a")).answer(403, { error: "forbidden" });
    busy.take([photo("y")], during);
    flush();
    expect(ids(busy)).toEqual(["a"]);
    busy.take([photo("z")], before);
    flush();
    expect(ids(busy)).toEqual(["z"]);
  });
});

describe("a delete", () => {
  it.each<[boolean, number, unknown, string]>([
    [true, 200, { deleted: true }, "deleted"],
    [false, 404, { error: "listing_not_found" }, "deletedFirst"],
  ])("answers %s for a %s", async (first, status, body, how) => {
    const { store, next } = setup();
    const ended = vi.fn();
    store.tell({ ended, claimWaits: vi.fn() });
    const deleted = store.deleteListing();
    await (await next("DELETE /dv_fern")).answer(status, body);
    expect(await deleted).toBe(first);
    expect(ended).toHaveBeenCalledExactlyOnceWith(how);
  });
});

interface Lost {
  start: (store: ListingPhotos) => Promise<boolean | number>;
  route: string;
  landed: readonly ListingPhoto[];
  done: boolean | number;
  notDone: boolean | number;
  not: string;
  unsure: string;
}

const LOST: Record<string, Lost> = {
  "a file": {
    start: (store) => store.add([file("a.jpg")]),
    route: "POST /photos",
    landed: [...three, photo("new")],
    done: 1,
    notDone: 0,
    not: NOT_ADDED,
    unsure: UNSURE_ADDED,
  },
  "an order": {
    start: (store) => store.move(0, 2),
    route: "PUT /photos",
    landed: [photo("b"), photo("c"), photo("a")],
    done: true,
    notDone: false,
    not: NOT_ORDERED,
    unsure: UNSURE_ORDERED,
  },
  "a description": {
    start: (store) => {
      type(store, "b", "The table");
      return store.describe(photo("b"));
    },
    route: "PATCH /photos/b",
    landed: [photo("a"), photo("b", "The table"), photo("c")],
    done: true,
    notDone: false,
    not: NOT_DESCRIBED,
    unsure: UNSURE_DESCRIBED,
  },
  "a removal": {
    start: (store) => store.remove("b"),
    route: "DELETE /photos/b",
    landed: [photo("a"), photo("c")],
    done: true,
    notDone: false,
    not: NOT_REMOVED,
    unsure: UNSURE_REMOVED,
  },
};

describe.each(Object.entries(LOST))("%s whose answer is lost", (_, lost) => {
  const lose = async (how: "fault" | "drop" = "fault") => {
    const built = setup();
    const done = lost.start(built.store);
    const asked = await built.next(lost.route);
    await (how === "drop" ? asked.drop() : asked.answer(500, { error: "Internal error" }));
    return { ...built, done, read: await built.next("GET ") };
  };

  it.each(["fault", "drop"] as const)(
    "is done when the photos show it, after a %s",
    async (how) => {
      const { store, done, read, asked } = await lose(how);
      await read.answer(200, reads(lost.landed));
      expect(await done).toBe(lost.done);
      flush();
      expect(store.photos()).toEqual(lost.landed);
      expect(store.problems()).toEqual([]);
      expect(store.news()).toBeNull();
      expect(asked).toEqual([]);
    },
  );

  it("says that it failed when the photos do not", async () => {
    const { store, done, read } = await lose();
    await read.answer(200, reads(three));
    expect(await done).toBe(lost.notDone);
    flush();
    expect(store.photos()).toEqual(three);
    expect(store.problems()).toEqual([lost.not]);
  });

  it.each<[string, (asked: Asked) => Promise<void>]>([
    ["no answer came", (asked) => asked.drop()],
    ["something before the API answered", (asked) => asked.answer(502, "Bad gateway")],
  ])(
    "says that it can't tell when %s and the photos do not show it, and blames nobody after",
    async (_ending, end) => {
      const { store, next } = setup();
      const done = lost.start(store);
      await end(await next(lost.route));
      await (await next("GET ")).answer(200, reads(three));
      expect(await done).toBe(lost.notDone);
      flush();
      expect(store.photos()).toEqual(three);
      expect(store.problems()).toEqual([lost.unsure]);

      type(store, "c", "The lights");
      void store.describe(photo("c"));
      await (
        await next("PATCH /photos/c")
      ).answer(200, {
        photos: [photo("a"), photo("b"), photo("c", "The lights")],
      });
      void store.move(0, 1);
      await (await next("PUT /photos")).answer(409, { error: "photos_changed" });
      await (await next("GET ")).answer(200, reads(lost.landed));
      expect(store.news()).toBe("The photos had changed. Here they are now.");
    },
  );

  it("says that it can't tell when the photos cannot be read, and blames nobody after", async () => {
    const { store, done, read, next } = await lose();
    await read.answer(500, { error: "Internal error" });
    expect(await done).toBe(lost.notDone);
    flush();
    expect(ids(store)).toEqual(["a", "b", "c"]);
    expect(store.problems()).toEqual([lost.unsure]);

    void store.move(0, 1);
    await (await next("PUT /photos")).answer(409, { error: "photos_changed" });
    await (await next("GET ")).answer(200, reads(lost.landed));
    expect(store.photos()).toEqual(lost.landed);
    expect(store.news()).toBe("The photos had changed. Here they are now.");
  });

  it("ends the listing when that is what has gone", async () => {
    const { store, done, read } = await lose();
    const ended = vi.fn();
    store.tell({ ended, claimWaits: vi.fn() });
    await read.answer(200, { listing: null, canEdit: true });
    expect(await done).toBe(lost.notDone);
    expect(ended).toHaveBeenCalledExactlyOnceWith("gone");
    expect(store.problems()).toEqual([]);
  });
});

describe("a change whose answer is lost", () => {
  it("is a colleague's doing when the photos it was for have changed", async () => {
    const { store, next } = setup();
    type(store, "b", "The table");
    void store.describe(photo("b"));
    await (await next("PATCH /photos/b")).answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads([photo("a"), photo("c")]));
    expect(store.news()).toBe(`${CHANGED} Here they are now.`);
    expect(store.problems()).toEqual([]);

    void store.move(0, 1);
    await (await next("PUT /photos")).answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads(three));
    expect(ids(store)).toEqual(["a", "b", "c"]);
    expect(store.news()).toBe(`${CHANGED} Here they are now.`);
  });

  it("keeps a description in its field when nobody can tell, to be sent again", async () => {
    const { store, next } = setup();
    type(store, "b", "The table");
    const first = store.describe(photo("b"));
    await (await next("PATCH /photos/b")).drop();
    await (await next("GET ")).drop();
    expect(await first).toBe(false);
    flush();
    expect(store.words(photo("b"))).toBe("The table");
    const again = store.describe(photo("b"));
    expect((await next("PATCH /photos/b")).body).toEqual({ altText: "The table" });
    void again;
  });

  it("names every file nobody can tell of in one line, and still sends the rest", async () => {
    const { store, next } = setup();
    const added = store.add([file("a.jpg"), file("b.jpg"), file("c.jpg")]);
    for (let n = 0; n < 2; n++) {
      // oxlint-disable-next-line no-await-in-loop
      await (await next("POST /photos")).drop();
      // oxlint-disable-next-line no-await-in-loop
      await (await next("GET ")).drop();
    }
    await (await next("POST /photos")).answer(201, { photos: [...three, photo("n")] });
    expect(await added).toBe(1);
    expect(store.problems()).toEqual([
      "We can't tell whether “a.jpg” and “b.jpg” were added. Reload the page to see.",
    ]);
    expect(store.waiting()).toBe(0);
  });

  it("does not take one file's photo for the next one's", async () => {
    const { store, next } = setup();
    const added = store.add([file("a.jpg"), file("b.jpg")]);
    await (await next("POST /photos")).drop();
    await (await next("GET ")).drop();
    await (await next("POST /photos")).answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads([...three, photo("n")]));
    expect(await added).toBe(0);
    expect(ids(store)).toEqual(["a", "b", "c", "n"]);
    expect(store.problems()).toEqual([
      "We can't tell whether “a.jpg” and “b.jpg” were added. Reload the page to see.",
    ]);
  });

  it("adds the second of two files once the photos show two new ones, and can't tell of the first", async () => {
    const { store, next } = setup();
    const added = store.add([file("a.jpg"), file("b.jpg")]);
    await (await next("POST /photos")).drop();
    await (await next("GET ")).drop();
    await (await next("POST /photos")).answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads([...three, photo("m"), photo("n")]));
    expect(await added).toBe(1);
    expect(ids(store)).toEqual(["a", "b", "c", "m", "n"]);
    expect(store.problems()).toEqual([UNSURE_ADDED]);
  });

  it("does not take a file still on its way for the next one, when its photo comes late", async () => {
    const { store, next } = setup();
    const added = store.add([file("a.jpg"), file("b.jpg")]);
    await (await next("POST /photos")).drop();
    await (await next("GET ")).answer(200, reads(three));
    await (await next("POST /photos")).answer(500, { error: "Internal error" });
    await (await next("GET ")).answer(200, reads([...three, photo("n")]));
    expect(await added).toBe(0);
    expect(store.problems()).toEqual([
      "We can't tell whether “a.jpg” and “b.jpg” were added. Reload the page to see.",
    ]);
  });

  it.each<[string, (built: ReturnType<typeof setup>) => Promise<void>]>([
    [
      "the photos could not be read",
      async ({ next }) => {
        await (await next("PATCH /photos/a")).answer(500, { error: "Internal error" });
        await (await next("GET ")).drop();
      },
    ],
    [
      "it may be on its way still",
      async ({ next }) => {
        await (await next("PATCH /photos/a")).drop();
        await (await next("GET ")).answer(200, reads([photo("a", "The barn")]));
      },
    ],
  ])("leaves a description to be put back while %s", async (_, lose) => {
    const barn = photo("a", "The barn");
    const built = setup([barn]);
    const { store, next } = built;
    type(store, "a", "The pool");
    const first = store.describe(barn);
    await lose(built);
    expect(await first).toBe(false);

    type(store, "a", "The barn");
    const back = store.describe(barn);
    const asked = await next("PATCH /photos/a");
    expect(asked.body).toEqual({ altText: "The barn" });
    await asked.answer(200, { photos: [barn] });
    expect(await back).toBe(true);
    expect(store.problems()).toEqual([]);
  });

  it.each([
    [403, "forbidden"],
    [400, "Missing or invalid fields"],
  ])("is not one that was refused: a %i reads nothing again", async (status, error) => {
    const { store, asked, next } = setup();
    void store.remove("b");
    await (await next("DELETE /photos/b")).answer(status, { error });
    expect(asked).toEqual([]);
    expect(store.problems()[0]).toBe(NOT_REMOVED);
  });
});

describe("a delete whose answer is lost", () => {
  const lose = async () => {
    const built = setup();
    const ended = vi.fn();
    built.store.tell({ ended, claimWaits: vi.fn() });
    const deleted = built.store.deleteListing();
    await (await built.next("DELETE /dv_fern")).answer(500, { error: "Could not delete listing" });
    return { ...built, ended, deleted, read: await built.next("GET ") };
  };

  it.each<[string, unknown]>([
    ["is gone", { listing: null, canEdit: true }],
    ["has another in its place", reads([], "dv_anew")],
  ])("is done when the listing %s", async (_, body) => {
    const { ended, deleted, read } = await lose();
    await read.answer(200, body);
    expect(await deleted).toBe(true);
    expect(ended).toHaveBeenCalledExactlyOnceWith("deleted");
  });

  it("failed when the listing is still there, and a later one is judged by itself", async () => {
    const { store, ended, deleted, read, next } = await lose();
    const failed = deleted.catch((err: unknown) => err);
    await read.answer(200, reads(three));
    expect(await failed).toMatchObject({ message: "Could not delete listing" });
    expect(ended).not.toHaveBeenCalled();
    const again = store.deleteListing();
    await (await next("DELETE /dv_fern")).answer(404, { error: "listing_not_found" });
    expect(await again).toBe(false);
    expect(ended).toHaveBeenCalledExactlyOnceWith("deletedFirst");
  });

  it("is the vendor's own when a second delete finds the listing gone", async () => {
    const { store, ended, deleted, read, next } = await lose();
    const unsure = deleted.catch((err: unknown) => err);
    await read.drop();
    expect(await unsure).toBeInstanceOf(AnswerLostError);
    expect(ended).not.toHaveBeenCalled();
    const again = store.deleteListing();
    await (await next("DELETE /dv_fern")).answer(404, { error: "listing_not_found" });
    expect(await again).toBe(true);
    expect(ended).toHaveBeenCalledExactlyOnceWith("deleted");
  });

  it("is in doubt when no answer came and the listing is still there, and the vendor's own once it is gone", async () => {
    const { store, next } = setup();
    const ended = vi.fn();
    store.tell({ ended, claimWaits: vi.fn() });
    const first = store.deleteListing().catch((err: unknown) => err);
    await (await next("DELETE /dv_fern")).drop();
    await (await next("GET ")).answer(200, reads(three));
    expect(await first).toBeInstanceOf(AnswerLostError);

    const second = store.deleteListing().catch((err: unknown) => err);
    await (await next("DELETE /dv_fern")).answer(500, { error: "Could not delete listing" });
    await (await next("GET ")).answer(200, reads(three));
    expect(await second).toMatchObject({ message: "Could not delete listing" });

    const third = store.deleteListing();
    await (await next("DELETE /dv_fern")).answer(404, { error: "listing_not_found" });
    expect(await third).toBe(true);
    expect(ended).toHaveBeenCalledExactlyOnceWith("deleted");
  });

  it("is the vendor's own when another request finds the listing gone", async () => {
    const { store, ended, deleted, read, next } = await lose();
    const unsure = deleted.catch((err: unknown) => err);
    await read.drop();
    expect(await unsure).toBeInstanceOf(AnswerLostError);
    void store.remove("b");
    await (await next("DELETE /photos/b")).answer(404, { error: "listing_not_found" });
    expect(ended).toHaveBeenCalledExactlyOnceWith("deleted");
  });
});
