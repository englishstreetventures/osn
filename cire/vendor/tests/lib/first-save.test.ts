import { AuthExpiredError } from "@shared/rp-auth";
import { describe, expect, it } from "vitest";

import { createFirstSave } from "../../src/lib/first-save";
import { AnswerLostError, type Listing, type ListingInput } from "../../src/lib/vendor-store";
import { LISTING } from "../test-support/dashboard";

const TYPED: ListingInput = {
  name: "Rosewood Barn",
  categories: ["venue", "catering"],
  description: "A barn by the river",
  email: null,
  priceMinMinor: 120_000,
  packages: [
    {
      name: "Day hire",
      description: null,
      price: { amountMinor: 120_000, currency: "AUD", kind: "from" },
    },
  ],
};

const made = (from: ListingInput, over: Partial<Listing> = {}): Listing => ({
  ...LISTING,
  id: "dv_made",
  description: null,
  email: null,
  phone: null,
  website: null,
  instagram: null,
  locationText: null,
  priceBand: null,
  priceMinMinor: null,
  priceMaxMinor: null,
  ...from,
  categories: from.categories.toSorted(),
  photos: [],
  ...over,
});

type Answer = Response | Error;
const listed = (listing: Listing | null) => Response.json({ listing, canEdit: true });
const refuses = (status: number, error: string) => Response.json({ error }, { status });
const fault = () => refuses(500, "Internal error");
const DROPPED = new TypeError("Failed to fetch");

function setup(...answers: Answer[]) {
  const asked: [method: string, listingId: unknown][] = [];
  const save = createFirstSave(async (_, init) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as ListingInput) : null;
    asked.push([init?.method ?? "GET", body?.listingId]);
    const answer = answers.shift();
    if (answer === undefined) throw new Error("nothing left to answer with");
    if (answer instanceof Error) throw answer;
    return answer;
  }, "org_fern");
  return { save, asked };
}

const PUT = ["PUT", null];
const GET = ["GET", undefined];

describe("a first save", () => {
  it("answered is the listing it answers with, and reads nothing", async () => {
    const { save, asked } = setup(listed(made(TYPED)));
    expect(await save(TYPED)).toMatchObject({ id: "dv_made" });
    expect(asked).toEqual([PUT]);
  });

  it.each<[string, Answer]>([
    ["a fault", fault()],
    ["no answer", DROPPED],
    ["an empty answer", Response.json(null)],
  ])("that landed is the listing the read finds, after %s", async (_, answer) => {
    const { save, asked } = setup(answer, listed(made(TYPED)));
    expect(await save(TYPED)).toMatchObject({ id: "dv_made", name: "Rosewood Barn" });
    expect(asked).toEqual([PUT, GET]);
  });

  it("that did not land fails as it was told", async () => {
    const { save } = setup(fault(), listed(null));
    await expect(save(TYPED)).rejects.toThrow("Internal error");
  });

  it.each<[string, Partial<ListingInput>]>([
    ["no packages", { packages: undefined }],
    ["an empty list of them", { packages: [] }],
  ])("with %s is told apart from a colleague's by the packages found", async (_, over) => {
    const typed = { ...TYPED, ...over };
    const own = setup(fault(), listed(made(typed, { packages: [] })));
    expect(await own.save(typed)).toMatchObject({ id: "dv_made" });
    const theirs = setup(fault(), listed(made(typed, { packages: TYPED.packages })));
    await expect(theirs.save(typed)).rejects.toThrow("listing_exists");
  });

  it.each<[string, Partial<Listing>]>([
    ["name", { name: "Rosewood" }],
    ["categories", { categories: ["venue"] }],
    ["description", { description: "A barn by the road" }],
    ["email address", { email: "hello@rosewood-barn.example" }],
    ["phone number", { phone: "+61 2 5550 0100" }],
    ["website", { website: "https://rosewood-barn.example" }],
    ["Instagram name", { instagram: "rosewoodbarn" }],
    ["location", { locationText: "Berry, New South Wales" }],
    ["price band", { priceBand: "$$" }],
    ["lowest price", { priceMinMinor: 1 }],
    ["highest price", { priceMaxMinor: 900_000 }],
    ["packages", { packages: [] }],
  ])("that finds a listing with another %s is told a colleague made one", async (_, over) => {
    const { save } = setup(fault(), listed(made(TYPED, over)));
    await expect(save(TYPED)).rejects.toThrow("listing_exists");
  });

  it("that finds a claim waiting is told of the claim", async () => {
    const { save } = setup(fault(), listed(made(TYPED, { awaitingConfirmation: true })));
    await expect(save(TYPED)).rejects.toThrow("listing_awaiting_confirmation");
  });

  it("refused reads nothing, and says why", async () => {
    for (const [status, error] of [
      [409, "listing_exists"],
      [403, "forbidden"],
      [429, "Too many requests"],
    ] as const) {
      const { save, asked } = setup(refuses(status, error));
      // oxlint-disable-next-line no-await-in-loop
      await expect(save(TYPED)).rejects.toThrow(error);
      expect(asked).toEqual([PUT]);
    }
  });

  it("from a session that has ended reads nothing", async () => {
    const { save, asked } = setup(new AuthExpiredError());
    await expect(save(TYPED)).rejects.toBeInstanceOf(AuthExpiredError);
    expect(asked).toEqual([PUT]);
  });
});

describe("a first save nobody can tell of", () => {
  const LATER = { ...TYPED, name: "Rosewood Barn and Garden" };

  it("says so", async () => {
    const { save } = setup(fault(), DROPPED);
    await expect(save(TYPED)).rejects.toBeInstanceOf(AnswerLostError);
  });

  it("that landed takes the next one as its own change", async () => {
    const { save, asked } = setup(
      fault(),
      DROPPED,
      refuses(409, "listing_exists"),
      listed(made(TYPED)),
      listed(made(LATER)),
    );
    await expect(save(TYPED)).rejects.toBeInstanceOf(AnswerLostError);
    expect(await save(LATER)).toMatchObject({ name: "Rosewood Barn and Garden" });
    expect(asked).toEqual([PUT, GET, PUT, GET, ["PUT", "dv_made"]]);
  });

  it("is still a colleague's listing when it is not the one that was sent", async () => {
    const { save } = setup(
      fault(),
      DROPPED,
      refuses(409, "listing_exists"),
      listed(made(TYPED, { name: "Theirs" })),
    );
    await expect(save(TYPED)).rejects.toBeInstanceOf(AnswerLostError);
    await expect(save(LATER)).rejects.toThrow("listing_exists");
  });

  it("that landed is known again when the change after it fails", async () => {
    const { save, asked } = setup(
      fault(),
      DROPPED,
      refuses(409, "listing_exists"),
      listed(made(TYPED)),
      fault(),
      refuses(409, "listing_exists"),
      listed(made(LATER)),
      listed(made(TYPED)),
    );
    await expect(save(TYPED)).rejects.toBeInstanceOf(AnswerLostError);
    await expect(save(LATER)).rejects.toThrow("Internal error");
    expect(await save(TYPED)).toMatchObject({ name: "Rosewood Barn" });
    expect(asked.at(-1)).toEqual(["PUT", "dv_made"]);
  });

  it.each<[string, () => Answer]>([
    ["no answer came", () => DROPPED],
    ["something before the API answered", () => new Response("Bad gateway", { status: 502 })],
  ])(
    "may be on its way when %s and there is no listing yet, and is known once it lands",
    async (_, lost) => {
      const { save, asked } = setup(
        lost(),
        listed(null),
        refuses(409, "listing_exists"),
        listed(made(TYPED)),
        listed(made(LATER)),
      );
      await expect(save(TYPED)).rejects.toBeInstanceOf(AnswerLostError);
      expect(await save(LATER)).toMatchObject({ name: "Rosewood Barn and Garden" });
      expect(asked).toEqual([PUT, GET, PUT, GET, ["PUT", "dv_made"]]);
    },
  );

  it("stays known past a later one that the API could not store", async () => {
    const { save } = setup(
      DROPPED,
      listed(null),
      fault(),
      listed(null),
      refuses(409, "listing_exists"),
      listed(made(TYPED)),
      listed(made(LATER)),
    );
    await expect(save(TYPED)).rejects.toBeInstanceOf(AnswerLostError);
    await expect(save(LATER)).rejects.toThrow("Internal error");
    expect(await save(LATER)).toMatchObject({ id: "dv_made" });
  });

  it("is done with once a save is answered", async () => {
    const { save } = setup(
      DROPPED,
      listed(null),
      listed(made(LATER)),
      refuses(409, "listing_exists"),
    );
    await expect(save(TYPED)).rejects.toBeInstanceOf(AnswerLostError);
    expect(await save(LATER)).toMatchObject({ id: "dv_made" });
    await expect(save(TYPED)).rejects.toThrow("listing_exists");
  });

  it("stays so while the listing cannot be read", async () => {
    const { save } = setup(fault(), DROPPED, refuses(409, "listing_exists"), fault());
    await expect(save(TYPED)).rejects.toBeInstanceOf(AnswerLostError);
    await expect(save(LATER)).rejects.toBeInstanceOf(AnswerLostError);
  });
});
