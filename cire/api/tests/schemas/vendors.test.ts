import { describe, expect, it } from "bun:test";

import { Schema } from "effect";

import {
  ConsumeClaimBody,
  CreateVendorBody,
  ReorderVendorsBody,
  SeedListingBody,
  UpsertListingBody,
} from "../../src/schemas/vendors";

const dec = <A>(s: Schema.Codec<A>, v: unknown) => Schema.decodeUnknownResult(s)(v);

describe("vendor schemas", () => {
  it("accepts a valid CRM vendor and rejects a bad category/status", () => {
    expect(
      dec(CreateVendorBody, { name: "Bloom", category: "florals", status: "researching" })._tag,
    ).toBe("Success");
    expect(
      dec(CreateVendorBody, { name: "Bloom", category: "not_a_cat", status: "researching" })._tag,
    ).toBe("Failure");
    expect(dec(CreateVendorBody, { name: "Bloom", category: "florals", status: "nope" })._tag).toBe(
      "Failure",
    );
    expect(
      dec(CreateVendorBody, { name: "", category: "florals", status: "researching" })._tag,
    ).toBe("Failure");
  });

  it("SeedListingBody requires an email and >=1 category", () => {
    expect(
      dec(SeedListingBody, { name: "Bloom", email: "a@b.co", categories: ["florals"] })._tag,
    ).toBe("Success");
    expect(dec(SeedListingBody, { name: "Bloom", email: "a@b.co", categories: [] })._tag).toBe(
      "Failure",
    );
    expect(dec(SeedListingBody, { name: "Bloom", categories: ["florals"] })._tag).toBe("Failure");
  });

  it("UpsertListingBody accepts multi-category + optional price band", () => {
    expect(
      dec(UpsertListingBody, {
        name: "Bloom",
        categories: ["florals", "decor_styling"],
        priceBand: "$$",
      })._tag,
    ).toBe("Success");
    expect(dec(UpsertListingBody, { name: "Bloom", categories: ["bad"] })._tag).toBe("Failure");
  });

  it.each([
    ["a line break", "Full\nday"],
    ["a zero-width space", "Full\u200Bday"],
    ["a right-to-left override", "Full \u202Eyad"],
    ["a letter that draws as blank", "\u3164"],
  ])("UpsertListingBody refuses a package name that holds %s", (_what, name) => {
    const listing = (packages: unknown) => ({ name: "Bloom", categories: ["florals"], packages });
    const pack = { name: "Full day", description: null, price: null };
    expect(dec(UpsertListingBody, listing([pack]))._tag).toBe("Success");
    expect(dec(UpsertListingBody, listing([{ ...pack, name }]))._tag).toBe("Failure");
  });

  it("UpsertListingBody keeps the line breaks of what a package includes", () => {
    const pack = { name: "Family 👨\u200D👩\u200D👧", description: "Chairs\nTables", price: null };
    expect(
      dec(UpsertListingBody, { name: "Bloom", categories: ["florals"], packages: [pack] })._tag,
    ).toBe("Success");
  });

  it("ReorderVendorsBody requires a status + id list", () => {
    expect(dec(ReorderVendorsBody, { status: "booked", orderedIds: ["ven_1"] })._tag).toBe(
      "Success",
    );
    expect(dec(ReorderVendorsBody, { status: "bad", orderedIds: [] })._tag).toBe("Failure");
  });

  it("ConsumeClaimBody requires an orgId", () => {
    expect(dec(ConsumeClaimBody, { orgId: "org_1" })._tag).toBe("Success");
    expect(dec(ConsumeClaimBody, {})._tag).toBe("Failure");
  });
});
