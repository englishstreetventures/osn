import { crc32, deflateSync } from "node:zlib";

import type { APIResponse, Locator, Page, Response } from "@playwright/test";

import { subscribe } from "../../src/billing";
import { billingRef, DB_FILES, DELETION_PERSON, MUSUBI_ORG, ORIGINS } from "../../src/config";
import { shoot } from "../support/cire-fund-gift";
import { openVendor } from "../support/cire-vendor-budget";
import {
  FROM_THE_OTHER_SIDE,
  FROM_THE_READERS_SIDE,
  messageOnPage,
  replyAsVendor,
} from "../support/cire-vendor-replies";
import { expect, queryOne, suiteNow, test, writeRow } from "../support/fixtures";
import { holdOrganiserSession, writeWedding } from "../support/organiser-session";

test.use({ locale: "en-GB" });

const FLOW = "cire-vendor-listing";
const VENDOR_LOCALE = "en-NZ";

const WEDDING = {
  id: "wed_e2e_vendor_listing",
  slug: "vendor-listing-wedding",
  name: "Vendor Listing Wedding",
  ownerHostId: "whost_e2e_vendor_listing_owner",
} as const;

const ADMIN = MUSUBI_ORG.member;
const COLLEAGUE = DELETION_PERSON.member;
const ORG = {
  id: "org_e2e_vendor_listing",
  handle: "e2e_vendor_listing",
  name: "Lantern Org",
  adminId: "orgm_e2e_vendor_listing_admin",
  colleagueId: "orgm_e2e_vendor_listing_colleague",
} as const;

const LISTING = {
  name: "Harbour Lantern Studio",
  category: "Photography",
  email: "lantern@e2e.test",
} as const;
const PACKAGE = { name: "Full day", amount: "1200" } as const;
const WORDS = "A lantern over the harbour at dusk";
const NO_WORDS = `Photo from ${LISTING.name}`;

const HOST = `${ORIGINS.cireHost}/#/w/${WEDDING.id}`;
const ENQUIRIES_API = `${ORIGINS.cireApi}/api/organiser/weddings/${WEDDING.id}/enquiries`;
const VENDOR_LISTING = `${ORIGINS.cireVendor}/#/orgs/${ORG.id}`;
const LISTING_API = `${ORIGINS.cireApi}/api/vendor/orgs/${ORG.id}/listing`;
const PHOTOS_API = `${LISTING_API}/photos`;

const FIRST = "We marry on 20 June 2099 in Sydney. Could you photograph the day?";
const REPLY = "I would love to. Shall we meet by the water first?";
const TOO_LATE = "Yes please. Any Saturday in May suits us.";
const HAS_LEFT = `${LISTING.name} has left Cire, so you can't write to them here any more.`;
const DELETED_BY_COLLEAGUE =
  "Error: Someone at your organisation deleted this listing, so nothing was saved. Save again to make a new one.";

const nowS = (): number => Math.floor(suiteNow() / 1000);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, sum]);
}

function pngOf(width: number, colour: readonly [number, number, number]): Buffer {
  const height = (width * 3) / 4;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.from([0, ...Array.from({ length: width }, () => colour).flat()]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => line)));
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", pixels),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const TEAL = { name: "first.png", mimeType: "image/png", buffer: pngOf(640, [38, 110, 118]) };
const AMBER = { name: "second.png", mimeType: "image/png", buffer: pngOf(600, [214, 150, 62]) };
const TEXT = { name: "third.png", mimeType: "image/png", buffer: Buffer.from("not a picture") };

function writeOrg(): void {
  writeRow(
    DB_FILES.osn,
    "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ORG.id,
    ORG.handle,
    ORG.name,
    ADMIN.profileId,
    nowS(),
    nowS(),
  );
  for (const [id, profileId, role] of [
    [ORG.adminId, ADMIN.profileId, "admin"],
    [ORG.colleagueId, COLLEAGUE.profileId, "member"],
  ] as const) {
    writeRow(
      DB_FILES.osn,
      "INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) VALUES (?, ?, ?, ?, ?)",
      id,
      ORG.id,
      profileId,
      role,
      nowS(),
    );
  }
}

function removeOrg(): void {
  for (const member of [ORG.adminId, ORG.colleagueId]) {
    writeRow(DB_FILES.osn, "DELETE FROM organisation_members WHERE id = ?", member);
  }
  writeRow(DB_FILES.osn, "DELETE FROM organisations WHERE id = ?", ORG.id);
}

function writeClaimAndDay(listingId: string): void {
  writeRow(
    DB_FILES.cire,
    "INSERT INTO vendor_claims (id, directory_vendor_id, token_hash, email, created_at, expires_at, consumed_at) VALUES ('vc_e2e_vendor_listing', ?, 'e2e-vendor-listing-spent-claim', ?, ?, ?, ?)",
    listingId,
    LISTING.email,
    nowS(),
    nowS(),
    nowS(),
  );
  writeRow(
    DB_FILES.cire,
    "INSERT INTO vendor_availability (directory_vendor_id, date, status) VALUES (?, '2099-06-20', 'available')",
    listingId,
  );
}

const ROWS_OF_A_LISTING = [
  ["directory_vendor_photos", "photos"],
  ["directory_vendor_packages", "packages"],
  ["directory_vendor_categories", "categories"],
  ["vendor_claims", "claims"],
  ["vendor_availability", "days"],
] as const;

function rowsOf(listingId: string): string {
  const count = (table: string, column: string) =>
    queryOne<{ n: number }>(
      DB_FILES.cire,
      `SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`,
      listingId,
    )?.n ?? -1;
  return [
    `${count("directory_vendors", "id")} listing`,
    ...ROWS_OF_A_LISTING.map(([table, what]) => `${count(table, "directory_vendor_id")} ${what}`),
  ].join(", ");
}

const listingsOfOrg = (): number =>
  queryOne<{ n: number }>(
    DB_FILES.cire,
    "SELECT count(*) AS n FROM directory_vendors WHERE owner_org_id = ?",
    ORG.id,
  )?.n ?? -1;

const enquiryOf = (listingId: string): string =>
  queryOne<{ held: string }>(
    DB_FILES.cire,
    `SELECT e.status || ', ' || v.name || ' in the couple''s list' AS held
       FROM vendor_enquiries e JOIN vendors v ON v.id = e.vendor_id
      WHERE e.wedding_id = ? AND e.directory_vendor_id = ? AND v.directory_vendor_id = ?`,
    WEDDING.id,
    listingId,
    listingId,
  )?.held ?? "none";

interface Photo {
  readonly id: string;
  readonly altText: string;
}

const photosOf = async (response: Response): Promise<readonly Photo[]> => {
  const body = (await response.json()) as {
    photos?: readonly Photo[];
    listing?: { photos: readonly Photo[] };
  };
  return body.photos ?? body.listing?.photos ?? [];
};

const answerOf = async (response: Response | APIResponse): Promise<string> => {
  const { error = "no error" } = (await response.json()) as { error?: string };
  return `${response.status()} ${error}`;
};

const answers = (page: Page, method: string, url: string | RegExp): Promise<Response> =>
  page.waitForResponse(
    (r) =>
      r.request().method() === method &&
      (typeof url === "string" ? r.url() === url : url.test(r.url())),
    { timeout: 60_000 },
  );

const listingForm = (page: Page) => page.getByRole("button", { name: "Save listing", exact: true });

async function saveListing(page: Page): Promise<Response> {
  const saved = answers(page, "PUT", LISTING_API);
  await listingForm(page).click();
  return saved;
}

const pictureIn = (within: Locator, words: string) =>
  within.getByRole("img", { name: words, exact: true });

async function widthOf(within: Locator, words: string): Promise<number> {
  const picture = pictureIn(within, words);
  await picture.scrollIntoViewIfNeeded();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  return picture.evaluate(async (img: HTMLImageElement) => {
    const file = new Image();
    file.src = img.currentSrc;
    await file.decode();
    return file.naturalWidth;
  });
}

async function threadAsRead(page: Page): Promise<string> {
  const words = page.getByText(HAS_LEFT, { exact: true });
  await expect(words).toBeVisible();
  const own = await messageOnPage(page, FIRST);
  const theirs = await messageOnPage(page, REPLY);
  const boxes = await page.getByRole("textbox", { name: "Reply", exact: true }).count();
  return `${own.side}, ${theirs.side}, ${boxes} reply boxes`;
}

const STILL_READ = `${FROM_THE_READERS_SIDE}, ${FROM_THE_OTHER_SIDE}, 0 reply boxes`;

test("cire-vendor-listing", async ({ page, context, browser, flow }) => {
  await flow.step("hold a session, a wedding and an organisation with no listing", async () => {
    await holdOrganiserSession(context, "vendor-listing");
    writeWedding(WEDDING);
    writeOrg();
  });
  const subscribed = await flow.step("the organisation subscribes to Vendor Pro", () =>
    subscribe(billingRef(ORG.id)),
  );
  flow.check("the billing Worker starts its trial", "trialing", subscribed);

  const admins = await browser.newContext({ locale: VENDOR_LOCALE });
  const colleagues = await browser.newContext({ locale: VENDOR_LOCALE });
  await holdOrganiserSession(admins, "vendor-listing-admin", ADMIN);
  await holdOrganiserSession(colleagues, "vendor-listing-colleague", COLLEAGUE);
  const vendor = await flow.newPage(admins);

  const first = await flow.step("vendor portal: an admin saves a first listing", async () => {
    await vendor.goto(VENDOR_LISTING);
    await vendor.getByRole("textbox", { name: /^Name/ }).fill(LISTING.name, { timeout: 60_000 });
    await expect(vendor.getByText("Save your listing first, then add photos.")).toBeVisible();
    const pickerBefore = await vendor.getByLabel("Add photos").count();
    await vendor.getByRole("checkbox", { name: LISTING.category, exact: true }).check();
    await vendor.getByRole("textbox", { name: "Email", exact: true }).fill(LISTING.email);
    await vendor.getByRole("button", { name: "Add package", exact: true }).click();
    const one = vendor.getByRole("group", { name: "Package 1 of 1", exact: true });
    await one.getByRole("textbox", { name: /^Package name/ }).fill(PACKAGE.name);
    await one.getByRole("combobox", { name: "Price", exact: true }).selectOption("from");
    await one.getByRole("textbox", { name: "Amount", exact: true }).fill(PACKAGE.amount);
    const currency = await vendor
      .getByRole("combobox", { name: "Prices in", exact: true })
      .inputValue();
    const saved = await saveListing(vendor);
    await expect(vendor.getByText("Listing saved")).toBeVisible();
    await expect(vendor.getByLabel("Add photos")).toBeEnabled();
    await one.scrollIntoViewIfNeeded();
    await shoot(vendor, FLOW, "listing-saved.png");
    const { listing } = (await saved.json()) as { listing: { id: string } };
    return { status: saved.status(), pickerBefore, currency, id: listing.id };
  });
  const listingId = first.id;
  flow.check("before the first save there is no way to add a photo", 0, first.pickerBefore);
  flow.check("a vendor reading in New Zealand is offered prices in", "NZD", first.currency);
  flow.check("cire-api saves the listing", 200, first.status);
  flow.check(
    "with its package's price in cents",
    "Full day 120000 NZD from",
    queryOne<{ held: string }>(
      DB_FILES.cire,
      `SELECT name || ' ' || price_minor || ' ' || currency || ' ' || price_kind AS held
         FROM directory_vendor_packages WHERE directory_vendor_id = ?`,
      listingId,
    )?.held ?? "none",
  );

  const added = await flow.step("add two pictures and a text file named third.png", async () => {
    const uploads: Promise<string>[] = [];
    vendor.on("response", (response) => {
      if (response.request().method() !== "POST" || response.url() !== PHOTOS_API) return;
      uploads.push(answerOf(response));
    });
    await vendor.getByLabel("Add photos").setInputFiles([TEAL, AMBER, TEXT]);
    const refused = vendor.getByRole("alert").filter({ hasText: TEXT.name });
    await expect(refused).toBeVisible();
    await expect(vendor.locator("[data-photo]")).toHaveCount(2);
    const statuses = await Promise.all(uploads);
    const widths = await vendor.locator("[data-photo] img").evaluateAll(async (all) => {
      const pictures = all as HTMLImageElement[];
      for (const picture of pictures) picture.loading = "eager";
      await Promise.all(pictures.map((picture) => picture.decode()));
      return pictures.map((picture) => picture.naturalWidth);
    });
    await vendor.locator("[data-photo]").last().scrollIntoViewIfNeeded();
    await shoot(vendor, FLOW, "photos-added.png");
    return { statuses, words: (await refused.textContent()) ?? "", widths };
  });
  flow.check(
    "cire-api takes the pictures and refuses the text by its bytes",
    "201 no error, 201 no error, 415 unsupported_image_type",
    added.statuses.join(", "),
  );
  flow.check(
    "the portal names the file it refused",
    `Error: “${TEXT.name}” isn't a JPEG, PNG or WebP photo.`,
    added.words,
  );
  flow.check(
    "the pictures show in the order they were chosen",
    "640, 600",
    added.widths.join(", "),
  );

  const ordered = await flow.step(
    "move the second picture first, describe it, then save the form",
    async () => {
      const order = answers(vendor, "PUT", PHOTOS_API);
      await vendor.getByRole("button", { name: /^Reorder photo 2,/ }).press("ArrowUp");
      const moved = await order;
      const cover = vendor.getByRole("group", { name: "Photo 1 of 2", exact: true });
      await expect(cover.getByText("Cover", { exact: true })).toBeVisible();
      const words = cover.getByRole("textbox", { name: "Describe this photo", exact: true });
      const describe = answers(vendor, "PATCH", /\/listing\/photos\/[^/]+$/);
      await words.fill(WORDS);
      await words.press("Tab");
      const described = await describe;
      const saved = await saveListing(vendor);
      await expect(pictureIn(vendor.locator("[data-photo]"), WORDS)).toBeVisible();
      await cover.scrollIntoViewIfNeeded();
      await shoot(vendor, FLOW, "photos-ordered.png");
      return {
        statuses: [moved, described, saved].map((r) => r.status()).join(" "),
        chosen: (await photosOf(described)).map(({ id }) => id),
        saved: await photosOf(saved),
      };
    },
  );
  flow.check("cire-api takes all three", "200 200 200", ordered.statuses);
  const inWords = (photos: readonly Photo[]) =>
    photos
      .map(({ id, altText }) => `${ordered.chosen.indexOf(id) + 1}: ${altText || "no words"}`)
      .join(", ");
  flow.check(
    "the save answers the order and the words",
    `1: ${WORDS}, 2: no words`,
    inWords(ordered.saved),
  );

  const reader = await flow.newPage(admins);
  const read = await flow.step("open the listing afresh", async () => {
    const answer = answers(reader, "GET", LISTING_API);
    await reader.goto(VENDOR_LISTING);
    const photos = await photosOf(await answer);
    await expect(reader.locator("[data-photo]")).toHaveCount(2);
    const width = await widthOf(reader.locator("[data-photo]").first(), WORDS);
    const field = await reader
      .getByRole("group", { name: "Photo 1 of 2", exact: true })
      .getByRole("textbox", { name: "Describe this photo", exact: true })
      .inputValue();
    return { photos, width, field };
  });
  flow.check("a fresh read keeps both", `1: ${WORDS}, 2: no words`, inWords(read.photos));
  flow.check(
    "its first photo is the second picture, described",
    `600 px, ${WORDS}`,
    `${read.width} px, ${read.field}`,
  );

  const views = page.getByRole("tablist", { name: "Views" });
  const card = await flow.step("host portal: the couple open Browse", async () => {
    await page.goto(`${HOST}/vendors/browse`);
    const enquire = page.getByRole("button", { name: `Enquire with ${LISTING.name}`, exact: true });
    await expect(enquire).toBeVisible({ timeout: 60_000 });
    const width = await widthOf(page.locator("[data-cover]"), WORDS);
    await shoot(page, FLOW, "browse-cover.png");
    return {
      width,
      src: (await pictureIn(page.locator("[data-cover]"), WORDS).getAttribute("src")) ?? "",
    };
  });
  flow.check("the card's picture has loaded and is the second one", "600 px", `${card.width} px`);

  const dialog = page.getByRole("dialog", { name: LISTING.name, exact: true });
  const opened = await flow.step("open the listing", async () => {
    await pictureIn(page.locator("[data-cover]"), WORDS).click();
    const photos = dialog.getByRole("list", { name: "Photos", exact: true });
    await expect(photos.getByRole("listitem")).toHaveCount(2);
    const inView = await widthOf(dialog, WORDS);
    await shoot(page, FLOW, "listing-opened.png");
    await dialog.getByRole("button", { name: "Next photo", exact: true }).click();
    await expect(dialog.getByText("2 of 2")).toBeVisible();
    const next = await widthOf(dialog, NO_WORDS);
    const one = dialog.getByRole("list", { name: "Packages", exact: true }).getByRole("listitem");
    const paragraphs = await one.getByRole("paragraph").allTextContents();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    return { photos: `${inView} px, then ${next} px`, sells: paragraphs.join(", ") };
  });
  flow.check("it shows two photos, the cover first", "600 px, then 640 px", opened.photos);
  flow.check(
    "and the package, its price told from other dollars",
    `${PACKAGE.name}, From NZ$1,200.00`,
    opened.sells,
  );

  const removed = await flow.step("vendor portal: remove the second photo", async () => {
    const answer = answers(vendor, "DELETE", /\/listing\/photos\/[^/]+$/);
    await vendor.getByRole("button", { name: "Remove photo 2", exact: true }).click();
    const response = await answer;
    await expect(vendor.locator("[data-photo]")).toHaveCount(1);
    await expect(vendor.getByRole("group", { name: "Photo 1 of 1", exact: true })).toBeVisible();
    return { status: response.status(), left: await photosOf(response) };
  });
  flow.check("cire-api removes it", 200, removed.status);
  flow.check("the described photo is the one left", `1: ${WORDS}`, inWords(removed.left));

  const reopened = await flow.step("the couple read Browse and the listing again", async () => {
    await page.reload();
    const cover = page.locator("[data-cover]");
    await expect(pictureIn(cover, WORDS)).toBeVisible({ timeout: 60_000 });
    await pictureIn(cover, WORDS).click();
    await expect(dialog.getByRole("list", { name: "Packages", exact: true })).toBeVisible();
    const photos = dialog.getByRole("list", { name: "Photos", exact: true });
    const inView = await widthOf(photos, WORDS);
    const count = await photos.getByRole("listitem").count();
    const turns = await dialog.getByRole("button", { name: "Next photo", exact: true }).count();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    return `${count} photo, ${inView} px, ${turns} buttons to the next`;
  });
  flow.check("the couple see that photo alone", "1 photo, 600 px, 0 buttons to the next", reopened);

  const sent = await flow.step("write to the vendor", async () => {
    await page.getByRole("button", { name: `Enquire with ${LISTING.name}`, exact: true }).click();
    const composer = page.getByRole("dialog", { name: `Enquire with ${LISTING.name}` });
    await composer.getByLabel("Your message", { exact: true }).fill(FIRST);
    const answer = answers(page, "POST", ENQUIRIES_API);
    await composer.getByRole("button", { name: "Send", exact: true }).click();
    const status = (await answer).status();
    await expect(composer).toBeHidden();
    return status;
  });
  flow.check("cire-api opens the enquiry", 201, sent);

  const replied = await flow.step("vendor portal: the vendor answers", async () => {
    await vendor
      .getByRole("group", { name: "Views" })
      .getByRole("button", { name: "Enquiries", exact: true })
      .click();
    await vendor
      .getByRole("button", { name: new RegExp(`^${WEDDING.name}`) })
      .click({ timeout: 60_000 });
    const { side } = await messageOnPage(vendor, FIRST);
    return { side, answer: await replyAsVendor(vendor, REPLY) };
  });
  flow.check("the vendor reads the couple's message", FROM_THE_OTHER_SIDE, replied.side);
  flow.check("cire-api takes the reply", "201 under a key", replied.answer);

  const thread = await flow.step("the couple open the thread, and leave it open", async () => {
    await page.getByRole("link", { name: `See your enquiry with ${LISTING.name}` }).click();
    await page.getByRole("button", { name: new RegExp(`^${LISTING.name}`) }).click();
    const own = await messageOnPage(page, FIRST);
    const theirs = await messageOnPage(page, REPLY);
    const boxes = await page.getByRole("textbox", { name: "Reply", exact: true }).count();
    return `${own.side}, ${theirs.side}, ${boxes} reply box`;
  });
  flow.check(
    "the thread holds both messages",
    `${FROM_THE_READERS_SIDE}, ${FROM_THE_OTHER_SIDE}, 1 reply box`,
    thread,
  );

  await flow.step("write a spent claim and a marked day beside the listing", async () =>
    writeClaimAndDay(listingId),
  );
  const EVERY_ROW = "1 listing, 1 photos, 1 packages, 1 categories, 1 claims, 1 days";
  flow.check("the listing has a row of every kind", EVERY_ROW, rowsOf(listingId));

  const refused = await flow.step("cire-api: a member deletes it and adds a photo", async () => {
    const headers = { origin: ORIGINS.cireVendor };
    const url = `${LISTING_API}/${listingId}`;
    const deletes = await colleagues.request.delete(url, { headers });
    flow.recordRequest("DELETE", url, deletes.status());
    const adds = await colleagues.request.post(PHOTOS_API, {
      headers: { ...headers, "content-type": AMBER.mimeType },
      data: AMBER.buffer,
    });
    flow.recordRequest("POST", PHOTOS_API, adds.status());
    return `${await answerOf(deletes)}, ${await answerOf(adds)}`;
  });
  flow.check("a member may do neither", "403 forbidden, 403 forbidden", refused);
  flow.check("and nothing changed", EVERY_ROW, rowsOf(listingId));

  const stale = await flow.newPage(colleagues);
  await flow.step("the member is made an admin, and opens the listing's form", async () => {
    writeRow(
      DB_FILES.osn,
      "UPDATE organisation_members SET role = 'admin' WHERE id = ?",
      ORG.colleagueId,
    );
    const calendar = answers(stale, "GET", /\/availability$/);
    await stale.goto(VENDOR_LISTING);
    await expect(stale.getByRole("textbox", { name: /^Name/ })).toHaveValue(LISTING.name, {
      timeout: 60_000,
    });
    await calendar;
  });

  const gone = await flow.step("the first admin deletes the listing", async () => {
    await reader.getByRole("button", { name: "Delete listing", exact: true }).click();
    const question = reader.getByRole("region", { name: "Delete this listing?", exact: true });
    await expect(question).toBeVisible();
    await question.scrollIntoViewIfNeeded();
    await shoot(reader, FLOW, "delete-question.png");
    const answer = answers(reader, "DELETE", `${LISTING_API}/${listingId}`);
    const calendar = answers(reader, "GET", /\/availability$/);
    await question.getByRole("button", { name: "Delete listing", exact: true }).click();
    const status = (await answer).status();
    await calendar;
    await expect(reader.getByText("Listing deleted")).toBeVisible();
    await expect(question).toBeHidden();
    await expect(reader.getByRole("textbox", { name: /^Name/ })).toHaveValue("");
    await shoot(reader, FLOW, "listing-deleted.png");
    return { status, photos: await reader.locator("[data-photo]").count() };
  });
  flow.check("cire-api deletes the listing", 200, gone.status);
  flow.check("no photo is left on the page", 0, gone.photos);
  flow.check(
    "no row of the listing is left",
    "0 listing, 0 photos, 0 packages, 0 categories, 0 claims, 0 days",
    rowsOf(listingId),
  );
  flow.check(
    "the enquiry is closed, and the couple keep their vendor",
    `closed, ${LISTING.name} in the couple's list`,
    enquiryOf(listingId),
  );

  const late = await flow.step("the colleague saves the form they had open", async () => {
    const answer = await answerOf(await saveListing(stale));
    const alert = stale.getByRole("alert").filter({ hasText: "deleted this listing" });
    await expect(alert).toBeVisible();
    await alert.scrollIntoViewIfNeeded();
    await shoot(stale, FLOW, "stale-form.png");
    return { answer, words: (await alert.textContent()) ?? "" };
  });
  flow.check("cire-api refuses it", "409 listing_gone", late.answer);
  flow.check("the portal says why", DELETED_BY_COLLEAGUE, late.words);
  flow.check("the organisation still has no listing", 0, listingsOfOrg());

  const picture = await flow.step("ask for the cover's address again", () =>
    page.evaluate(async (address) => {
      const response = await fetch(address, { cache: "no-store", credentials: "include" });
      const { error } = (await response.json()) as { error?: string };
      return `${response.status} ${error ?? "no error"}`;
    }, card.src),
  );
  flow.check("cire-api has no such picture", "404 photo_not_found", picture);

  const answered = await flow.step("the couple reply in the thread they left open", async () => {
    await page.getByRole("textbox", { name: "Reply", exact: true }).fill(TOO_LATE);
    const answer = answers(page, "POST", /\/enquiries\/[^/]+\/messages$/);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const refusal = await answerOf(await answer);
    const asRead = await threadAsRead(page);
    await shoot(page, FLOW, "thread-closed.png");
    return { refusal, asRead };
  });
  flow.check("cire-api refuses the reply", "409 listing_gone", answered.refusal);
  flow.check("the messages stay, with why nobody can write", STILL_READ, answered.asRead);

  const afresh = await flow.newPage(context);
  const again = await flow.step("they open the thread afresh", async () => {
    await afresh.goto(`${HOST}/vendors/enquiries`);
    await afresh
      .getByRole("button", { name: new RegExp(`^${LISTING.name}`) })
      .click({ timeout: 60_000 });
    const asRead = await threadAsRead(afresh);
    await shoot(afresh, FLOW, "thread-closed-afresh.png");
    return asRead;
  });
  flow.check("it reads the same", STILL_READ, again);

  const left = await flow.step("Browse again, in the tab that had shown the listing", async () => {
    await views.getByRole("tab", { name: "Browse" }).click();
    await expect(page.locator("[data-listing-name]").first()).toBeVisible();
    const listing = page.locator("[data-listing-name]").filter({ hasText: LISTING.name });
    await expect(listing).toHaveCount(0);
    await shoot(page, FLOW, "browse-after.png");
    return listing.count();
  });
  flow.check("the listing is not there", 0, left);

  const kept = await flow.step(
    "the wedding moves to a plan with My vendors, and the couple open the vendor there",
    async () => {
      writeRow(DB_FILES.cire, "UPDATE weddings SET tier = 'gold' WHERE id = ?", WEDDING.id);
      const tasks = answers(page, "GET", /\/tasks$/);
      await page.reload();
      await tasks;
      await views.getByRole("tab", { name: "My vendors" }).click();
      const details = await openVendor(page, LISTING.name);
      await expect(details.getByText("No longer on Cire", { exact: true })).toBeVisible();
      return details.getByRole("button", { name: /^Enquire/ }).count();
    },
  );
  flow.check("the vendor is marked as gone, and there is no Enquire", 0, kept);

  await flow.step("the vendor's organisation goes", async () => {
    await admins.close();
    await colleagues.close();
    removeOrg();
  });
});
