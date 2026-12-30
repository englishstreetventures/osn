import { PACKAGE_PRICE_KINDS, VENDOR_AVAILABILITY_STATUSES, VENDOR_STATUSES } from "@cire/db";
import { Schema } from "effect";

import { SERVICE_CATEGORIES } from "../lib/service-categories";
import { noHiddenCharacter } from "./no-hidden-character";
import { CalendarDate, Currency } from "./settings";

/** One of the service categories, by its key. */
export const CategoryKey = Schema.Literals(SERVICE_CATEGORIES.map((c) => c.key));
const Status = Schema.Literals(VENDOR_STATUSES);
const NonEmpty = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const OptText = Schema.optional(
  Schema.Union([Schema.String.check(Schema.isMaxLength(2000)), Schema.Null]),
);
const Email = Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(200));
/** An amount in minor units, up to the most a money column takes from a request. */
export const Minor = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(9_000_000_000_000),
);
const OptMinor = Schema.optional(Schema.Union([Minor, Schema.Null]));
const PriceBand = Schema.optional(
  Schema.Union([Schema.Literals(["$", "$$", "$$$", "$$$$"]), Schema.Null]),
);

export const CreateVendorBody = Schema.Struct({
  name: NonEmpty,
  category: CategoryKey,
  status: Schema.optional(Status),
  contactName: OptText,
  email: OptText,
  phone: OptText,
  notes: OptText,
  quotedMinor: OptMinor,
});

export const UpdateVendorBody = Schema.Struct({
  name: Schema.optional(NonEmpty),
  category: Schema.optional(CategoryKey),
  status: Schema.optional(Status),
  contactName: OptText,
  email: OptText,
  phone: OptText,
  notes: OptText,
  quotedMinor: OptMinor,
});

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const Amount = Schema.Union([Minor, Schema.Null]);
const Stamp = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(8_640_000_000_000_000),
);

/** Organiser books a vendor, at the quote their page showed. */
export const BookVendorBody = Schema.Struct({ quotedMinor: Amount });

/** Organiser takes a booking back, by the receipt it answered. */
export const UnbookVendorBody = Schema.Struct({
  status: Schema.Literals(VENDOR_STATUSES.filter((status) => status !== "booked")),
  bookedAt: Stamp,
  line: Schema.Union([
    Schema.Struct({
      id: Id,
      change: Schema.Literals(["made", "linked", "quoted"]),
      quotedMinor: Amount,
      was: Amount,
      at: Stamp,
    }),
    Schema.Null,
  ]),
  task: Schema.Union([Schema.Struct({ id: Id, completedAt: Stamp }), Schema.Null]),
});

export const ReorderVendorsBody = Schema.Struct({
  status: Status,
  orderedIds: Schema.Array(Schema.String.check(Schema.isMinLength(1))).check(
    Schema.isMaxLength(500),
  ),
});

/** Organiser seeds a directory listing + invites a vendor by email to claim it. */
export const SeedListingBody = Schema.Struct({
  name: NonEmpty,
  email: Email,
  categories: Schema.Array(CategoryKey).check(Schema.isMinLength(1)),
  description: OptText,
  phone: OptText,
  website: OptText,
  instagram: OptText,
  locationText: OptText,
});

/** Organiser sends a listed vendor's claim invite again. */
export const InviteAgainBody = Schema.Struct({ email: Email });

/** The most packages one listing holds. */
export const MAX_LISTING_PACKAGES = 6;

const ListingPackage = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100), noHiddenCharacter),
  description: Schema.Union([Schema.String.check(Schema.isMaxLength(1000)), Schema.Null]),
  price: Schema.Union([
    Schema.Struct({
      amountMinor: Minor,
      currency: Currency,
      kind: Schema.Literals(PACKAGE_PRICE_KINDS),
    }),
    Schema.Null,
  ]),
});

/**
 * Vendor create/update of their own listing (one per org). `packages` replaces
 * every package of the listing, in the order given; without it they stay.
 * `listingId` is the listing the form was filled in for, or null when the
 * portal knew of none: the save is refused once that is no longer so. A portal
 * that sends no `listingId` saves whichever listing there is.
 */
export const UpsertListingBody = Schema.Struct({
  name: NonEmpty,
  categories: Schema.Array(CategoryKey).check(Schema.isMinLength(1)),
  description: OptText,
  email: OptText,
  phone: OptText,
  website: OptText,
  instagram: OptText,
  locationText: OptText,
  priceBand: PriceBand,
  priceMinMinor: OptMinor,
  priceMaxMinor: OptMinor,
  packages: Schema.optional(
    Schema.Array(ListingPackage).check(Schema.isMaxLength(MAX_LISTING_PACKAGES)),
  ),
  listingId: Schema.optional(Schema.NullOr(Id)),
});

/** The most photos one listing holds. */
export const MAX_LISTING_PHOTOS = 12;

/** The most characters a photo's description holds. */
export const MAX_PHOTO_ALT = 200;

/** Vendor says what a photo of its listing shows; empty takes the words away. */
export const DescribePhotoBody = Schema.Struct({
  altText: Schema.String.check(Schema.isMaxLength(MAX_PHOTO_ALT), noHiddenCharacter),
});

/** Vendor orders its listing's photos by naming every one, each once. */
export const OrderPhotosBody = Schema.Struct({
  photoIds: Schema.Array(Id).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_LISTING_PHOTOS),
    Schema.makeFilter((ids) =>
      new Set(ids).size === ids.length ? undefined : "a photo is named twice",
    ),
  ),
});

/** Vendor consumes a claim token, binding the listing to their chosen org. */
export const ConsumeClaimBody = Schema.Struct({
  orgId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});

/** Organiser adds a directory listing to their wedding CRM under one category. */
export const AddFromDirectoryBody = Schema.Struct({
  category: CategoryKey,
});

const MAX_AVAILABILITY_CHANGES = 200;

const DayMark = Schema.Union([Schema.Literals(VENDOR_AVAILABILITY_STATUSES), Schema.Null]);

/**
 * Vendor marks days on its calendar, or clears them with a null status. A
 * change that carries `from` applies only while the day still holds that.
 */
export const SetAvailabilityBody = Schema.Struct({
  changes: Schema.Array(
    Schema.Struct({
      date: CalendarDate,
      status: DayMark,
      from: Schema.optional(DayMark),
    }),
  ).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_AVAILABILITY_CHANGES),
    Schema.makeFilter((changes) =>
      new Set(changes.map((change) => change.date)).size === changes.length
        ? undefined
        : "a day is named twice",
    ),
  ),
});
