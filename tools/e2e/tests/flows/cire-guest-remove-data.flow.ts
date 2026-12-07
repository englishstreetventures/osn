/**
 * A guest removes the links between their Musubi account and cire's guest
 * seats, keeps their Musubi account and everything they host, while another
 * person linked to a seat of the same household comes through untouched.
 *
 * `CIRE_GUEST_REMOVAL_PERSON` is seeded in osn-api: an account signed in to
 * Musubi with a passkey the page's virtual authenticator holds. The flow
 * writes its cire rows: an organiser session (so it spends none of the run's
 * sign-in windows), a wedding the person owns, and a wedding where one
 * household holds two seats, the person's and a bystander's, each linked to
 * its account and each with a reply sent signed in. The E2E stack runs with
 * `cire.account-linking` off, so no page draws the link box; the rows are
 * written as a link and a signed-in reply leave them. It reaches osn-api from
 * `CIRE_GUEST_REMOVAL_ADDRESS`, so its grants and step-up spend their own
 * windows.
 *
 * On cire's "Remove my Cire data", the guest part lists the invited wedding
 * before the host part. The person confirms on Musubi from the guest part,
 * with the passkey, comes back and removes their guest links. Their link is
 * gone and their reply has lost its "signed in" mark, while the reply itself,
 * the bystander's link and mark, the wedding they host, their cire session and
 * their Musubi account all stay. The host part asks for a fresh confirmation:
 * the one the guest removal spent arms nothing else. Screenshots of the screen
 * before and after are the artifacts.
 */

import { createHash } from "node:crypto";
import { resolve } from "node:path";

import type { Page } from "@playwright/test";

import {
  CIRE_GUEST_REMOVAL_ADDRESS,
  CIRE_GUEST_REMOVAL_PERSON as P,
  DB_FILES,
  ORIGINS,
  SCREENSHOT_DIR,
} from "../../src/config";
import {
  addVirtualAuthenticator,
  callOsnApiFrom,
  expect,
  queryOne,
  test,
  writeRow,
} from "../support/fixtures";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * The cire rows the flow starts from: the person's organiser session (the
 * token's SHA-256, as cire's sign-in leaves it), the wedding they own, and
 * the invited wedding's one household, whose two seats each hold a link and a
 * reply sent signed in.
 */
function writeCireRows() {
  const now = Math.floor(Date.now() / 1000);
  const { invited, bystander } = P;
  writeRow(
    DB_FILES.cire,
    "INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, email, handle, display_name, avatar_url, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
    "oss_e2e_guestrm",
    sha256(P.cireSession),
    P.profileId,
    `sub_${P.profileId}`,
    P.email,
    P.handle,
    P.name,
    now + 24 * 60 * 60,
    now,
  );
  for (const [id, slug, name] of [
    [P.own.id, "guest-remover-own-wedding", P.own.name],
    [invited.id, "guest-remover-invited-wedding", invited.name],
  ] as const) {
    writeRow(
      DB_FILES.cire,
      "INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      id,
      slug,
      name,
      now,
      now,
    );
  }
  writeRow(
    DB_FILES.cire,
    "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES (?, ?, ?, ?, 'owner', ?)",
    "whost_e2e_grm_own",
    P.own.id,
    P.profileId,
    P.profileId,
    now,
  );
  writeRow(
    DB_FILES.cire,
    "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone) VALUES (?, ?, 'reception', 'Reception', '2099-06-20T16:00:00+00:00', '2099-06-20T22:00:00+00:00', 'UTC')",
    invited.eventId,
    invited.id,
  );
  writeRow(
    DB_FILES.cire,
    "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES (?, ?, 'TESTGRM-ASH-GG77', 'Lakeside', ?, ?)",
    invited.familyId,
    invited.id,
    now,
    now,
  );
  for (const [seat, first, accountId, profileId, dietary] of [
    [invited.seat, "Gus", P.accountId, P.profileId, "Vegetarian"],
    [bystander.seat, "Bea", bystander.accountId, bystander.profileId, ""],
  ] as const) {
    writeRow(
      DB_FILES.cire,
      "INSERT INTO guests (id, family_id, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, 'Lakeside', ?, ?)",
      seat,
      invited.familyId,
      first,
      now,
      now,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO guest_events (guest_id, event_id) VALUES (?, ?)",
      seat,
      invited.eventId,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO rsvps (id, guest_id, event_id, status, dietary, created_at, submitted_by_guest_id, submitted_via_link) VALUES (?, ?, ?, 'attending', ?, ?, ?, 1)",
      `rsvp_${seat}`,
      seat,
      invited.eventId,
      dietary,
      now,
      seat,
    );
    writeRow(
      DB_FILES.cire,
      "INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id, osn_profile_id, linked_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      `gal_${seat}`,
      seat,
      invited.familyId,
      invited.id,
      accountId,
      profileId,
      now,
      now,
    );
  }
}

const linksOf = (accountId: string) =>
  queryOne<{ n: number }>(
    DB_FILES.cire,
    "SELECT count(*) AS n FROM guest_account_links WHERE osn_account_id = ?",
    accountId,
  )?.n ?? 0;

const replyOf = (seat: string) =>
  queryOne<{ status: string; dietary: string; by: string | null; signedIn: number }>(
    DB_FILES.cire,
    "SELECT status, dietary, submitted_by_guest_id AS by, submitted_via_link AS signedIn FROM rsvps WHERE guest_id = ?",
    seat,
  );

/** The whole page, without the dev toolbar the E2E stack's Astro draws over it. */
async function shot(page: Page, name: string): Promise<void> {
  await page.addStyleTag({ content: "astro-dev-toolbar { display: none !important; }" });
  await page.screenshot({
    path: resolve(SCREENSHOT_DIR, "cire-guest-remove-data", name),
    animations: "disabled",
    fullPage: true,
  });
}

test("cire-guest-remove-data", async ({ page, context, flow }) => {
  // A step-up and the removal.
  test.slow();
  await callOsnApiFrom(context, CIRE_GUEST_REMOVAL_ADDRESS);
  const authenticator = await addVirtualAuthenticator(page);

  await flow.step(
    "hold the seeded Musubi session, the cire session, the links and the signed-in replies",
    async () => {
      writeCireRows();
      await context.addCookies([
        {
          name: "osn_session",
          value: P.session.token,
          url: ORIGINS.osnApi,
          httpOnly: true,
          sameSite: "Lax",
        },
        { name: "osn_has_session", value: "1", url: ORIGINS.osnApi, sameSite: "Lax" },
        {
          name: "cire_org_session",
          value: P.cireSession,
          url: ORIGINS.cireApi,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      await authenticator.hold(P.passkeyId, P.passkeyUserId);
    },
  );
  flow.check("the authenticator holds one passkey", 1, (await authenticator.credentials()).length);

  const guestPart = page.locator("[data-guest-removal]");
  const before = await flow.step("open Remove my Cire data from the account menu", async () => {
    await page.goto(`${ORIGINS.cireHost}/`);
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Remove my Cire data" }).click();
    await expect(
      page.getByRole("heading", { level: 3, name: "Your guest invitations" }),
    ).toBeVisible();
    await expect(guestPart.getByText(P.invited.name, { exact: true })).toBeVisible();
    await shot(page, "before.png");
    // Headings in page order: the guest part comes before the host part.
    return page.getByRole("heading", { level: 3 }).allTextContents();
  });
  flow.check(
    "the guest part comes before the host part",
    "Your guest invitations > What happens as a host",
    before
      .filter((h) => h === "Your guest invitations" || h === "What happens as a host")
      .join(" > "),
  );
  flow.check(
    "the guest part names the invited wedding and the one seat linked there",
    true,
    (await guestPart.getByRole("listitem").filter({ hasText: P.invited.name }).textContent())
      ?.replace(/\s+/g, " ")
      .includes("Linked to 1 guest here") ?? false,
  );
  flow.check(
    "the wedding they host is not listed as an invitation",
    0,
    await guestPart.getByText(P.own.name).count(),
  );

  await flow.step("confirm it's them on Musubi, from the guest part", async () => {
    await page
      .getByRole("button", { name: "Confirm on Musubi to remove your guest links" })
      .click();
    await page.waitForURL(`${ORIGINS.musubi}/confirm/**`);
    await expect(page.getByRole("heading", { name: "Remove your Cire data" })).toBeVisible();
    await page.getByRole("button", { name: "Confirm it's you" }).click();
    await page.getByRole("button", { name: "Use passkey" }).click();
    await page.waitForURL(`${ORIGINS.cireHost}/**`);
    await expect(page.getByRole("button", { name: "Remove my guest links" })).toBeVisible();
  });
  flow.check("their link stays until they press Remove", 1, linksOf(P.accountId));
  flow.check(
    "their reply keeps its signed-in mark until then",
    1,
    replyOf(P.invited.seat)?.signedIn ?? -1,
  );

  await flow.step("remove their guest links", async () => {
    await page.getByRole("button", { name: "Remove my guest links" }).click();
    await expect(page.getByText("Your guest links are removed.")).toBeVisible();
    await shot(page, "after.png");
  });

  flow.check("their link is gone", 0, linksOf(P.accountId));
  const theirs = replyOf(P.invited.seat);
  flow.check("their reply has lost the signed-in mark", 0, theirs?.signedIn ?? -1);
  flow.check(
    "their reply's answers stay",
    `attending|Vegetarian|${P.invited.seat}`,
    theirs ? `${theirs.status}|${theirs.dietary}|${theirs.by}` : "no reply",
  );
  flow.check("the bystander's link stays", 1, linksOf(P.bystander.accountId));
  const bystanders = replyOf(P.bystander.seat);
  flow.check("the bystander's reply keeps its signed-in mark", 1, bystanders?.signedIn ?? -1);
  flow.check(
    "the bystander's reply's answers stay",
    `attending||${P.bystander.seat}`,
    bystanders ? `${bystanders.status}|${bystanders.dietary}|${bystanders.by}` : "no reply",
  );
  flow.check(
    "the wedding they host keeps its seat",
    1,
    queryOne<{ n: number }>(
      DB_FILES.cire,
      "SELECT count(*) AS n FROM wedding_hosts WHERE wedding_id = ? AND osn_profile_id = ? AND role = 'owner'",
      P.own.id,
      P.profileId,
    )?.n ?? 0,
  );
  flow.check(
    "their cire session stays",
    1,
    queryOne<{ n: number }>(
      DB_FILES.cire,
      "SELECT count(*) AS n FROM organiser_sessions WHERE osn_profile_id = ?",
      P.profileId,
    )?.n ?? 0,
  );
  flow.check(
    "their Musubi account stays",
    1,
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT count(*) AS n FROM accounts WHERE id = ?",
      P.accountId,
    )?.n ?? 0,
  );
  flow.check(
    "the host part asks for a fresh confirmation",
    1,
    await page.getByRole("button", { name: "Confirm on Musubi", exact: true }).count(),
  );
});
