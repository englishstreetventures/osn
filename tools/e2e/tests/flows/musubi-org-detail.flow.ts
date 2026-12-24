import { mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  ORGANISATION_INVITE_LIFETIME_SECONDS,
  organisationInviteExpiresAt,
} from "@osn/db/organisation-invites";
import type { Page } from "@playwright/test";

import { billingCalls, holdsVendorPro, subscribe } from "../../src/billing";
import { billingRef, DB_FILES, MUSUBI_ORG, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import type { CapturedMail } from "../../src/mail";
import { watchPlaceholders } from "../support/draw-watch";
import {
  expect,
  holdMethod,
  mailFor,
  onSuiteClock,
  queryOne,
  signInToMusubiAsDev,
  suiteNow,
  test,
  writeRow,
} from "../support/fixtures";
import {
  animationsSettled,
  authorizeDeadSurfaces,
  busyButtonHeld,
  onPhone,
  orgCreateDialogSurfaces,
  orgEditDialogSurfaces,
  orgListSurfaces,
  orgRosterSurfaces,
  phoneTall,
  searchPagePhoneSurfaces,
  searchSurfaces,
} from "../support/musubi-surfaces";
import { holdOverlay } from "../support/overlay-frames";

const { org, member, otherOrg, declinedOrg, handoverOrg, offerOrg } = MUSUBI_ORG;

const INVITE_SUBJECT = "You're invited to an organisation";

const OFFER_SUBJECT = "You're offered an organisation";

const SHOTS = join(SCREENSHOT_DIR, "musubi-org-detail");

const MEMBERS_ONLY = "Only members can see who belongs to this organisation.";

const BAD_HANDLE = "Not_A_Handle";

async function hold(page: Page, url: string): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(url, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

async function forgottenRefs(): Promise<string[]> {
  return (await billingCalls()).filter((call) => call.method === "forget").map((call) => call.ref);
}

function queuedForgets(orgId: string): number {
  return (
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT count(*) AS n FROM organisation_billing_forgets WHERE organisation_id = ?",
      orgId,
    )?.n ?? -1
  );
}

const suiteSeconds = (): number => Math.floor(suiteNow() / 1000);

function profileIdOf(handle: string): string {
  return (
    queryOne<{ id: string }>(DB_FILES.osn, "SELECT id FROM users WHERE handle = ?", handle)?.id ??
    ""
  );
}

function orgIdOf(handle: string): string {
  return (
    queryOne<{ id: string }>(DB_FILES.osn, "SELECT id FROM organisations WHERE handle = ?", handle)
      ?.id ?? ""
  );
}

function ownerIdOf(orgId: string): string {
  return (
    queryOne<{ owner_id: string }>(
      DB_FILES.osn,
      "SELECT owner_id FROM organisations WHERE id = ?",
      orgId,
    )?.owner_id ?? ""
  );
}

function roleIn(orgId: string, profileId: string): string {
  return (
    queryOne<{ role: string }>(
      DB_FILES.osn,
      "SELECT role FROM organisation_members WHERE organisation_id = ? AND profile_id = ?",
      orgId,
      profileId,
    )?.role ?? "none"
  );
}

interface InviteRow {
  readonly kind: string;
  readonly role: string;
  readonly invited_by: string;
  readonly life: number;
}

function inviteTo(orgId: string, profileId: string): InviteRow | undefined {
  return queryOne<InviteRow>(
    DB_FILES.osn,
    "SELECT kind, role, invited_by, expires_at - created_at AS life FROM organisation_invites WHERE organisation_id = ? AND profile_id = ?",
    orgId,
    profileId,
  );
}

const described = (row: InviteRow | undefined): string =>
  row ? `${row.kind} ${row.role} ${row.life}s` : "none";

function writeInvite(
  id: string,
  orgId: string,
  profileId: string,
  invitedBy: string,
  createdAt: number,
): void {
  writeRow(
    DB_FILES.osn,
    "INSERT INTO organisation_invites (id, organisation_id, profile_id, invited_by, kind, role, created_at, expires_at) VALUES (?, ?, ?, ?, 'member', 'member', ?, ?)",
    id,
    orgId,
    profileId,
    invitedBy,
    createdAt,
    organisationInviteExpiresAt(createdAt),
  );
}

function writeMember(id: string, orgId: string, profileId: string, role: string): void {
  writeRow(
    DB_FILES.osn,
    "INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) VALUES (?, ?, ?, ?, ?)",
    id,
    orgId,
    profileId,
    role,
    suiteSeconds(),
  );
}

async function lastMail(
  email: string,
  subject: string,
  orgHandle: string,
): Promise<CapturedMail | undefined> {
  const about = (message: CapturedMail) =>
    message.subject.startsWith(subject) && message.text.includes(`@${orgHandle} `);
  return (await mailFor(email, about)).findLast(about);
}

async function shot(page: Page, name: string): Promise<void> {
  await animationsSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

function memberRows(): number {
  const row = queryOne<{ n: number }>(
    DB_FILES.osn,
    "SELECT count(*) AS n FROM organisation_members m JOIN organisations o ON o.id = m.organisation_id WHERE o.handle = ?",
    org.handle,
  );
  return row?.n ?? 0;
}

test("musubi-org-detail", async ({ page, flow }) => {
  const token = await signInToMusubiAsDev(flow, page, "/organisations");
  await expect(page.getByRole("heading", { level: 1, name: "Organisations" })).toBeVisible();
  flow.check("list tab title", "Organisations · Musubi", await page.title());

  const createDialog = page.getByRole("dialog", { name: "Create organisation" });
  const createOpened = await holdOverlay(page, '[role="dialog"]', "ui-enter", 0);
  await flow.step("fill the create dialog", async () => {
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(createDialog.getByLabel("Handle", { exact: true })).toBeFocused();
    await createDialog.getByLabel("Handle", { exact: true }).fill(org.handle);
    await createDialog.getByLabel("Name", { exact: true }).fill(org.name);
  });
  await orgCreateDialogSurfaces(flow, page, createOpened);
  const orgLink = page.getByRole("link", { name: new RegExp(org.name) });
  const orgsUrl = `${ORIGINS.osnApi}/organisations`;
  const createHeld = holdMethod("POST");
  const createReread = holdMethod("GET");
  await page.route(orgsUrl, createReread.handler);
  await page.route(orgsUrl, createHeld.handler);
  const reread = page.waitForRequest(
    (request) => request.url() === orgsUrl && request.method() === "GET",
  );
  try {
    await flow.step("create the organisation: Create waits on the POST", async () => {
      await createDialog.getByRole("button", { name: "Create", exact: true }).click();
      await expect(createDialog.getByRole("button", { name: "Creating…" })).toBeVisible();
    });
    await busyButtonHeld(
      flow,
      createDialog.getByRole("button", { name: "Creating…" }),
      "Creating…",
      "create busy",
    );
  } finally {
    createHeld.release();
    await page.unroute(orgsUrl, createHeld.handler);
  }
  let createdWhileHeld = false;
  try {
    await flow.step("create the organisation", async () => {
      await expect(page.getByText(`Created ${org.name}`)).toBeVisible();
      await reread;
      await expect(orgLink).toBeVisible();
      createdWhileHeld = true;
    });
  } finally {
    createReread.release();
    await page.unroute(orgsUrl, createReread.handler);
  }
  flow.check(
    "organisations: the new row drawn before the list is read again",
    true,
    createdWhileHeld,
  );
  flow.check("organisation created", true, flow.saw("POST osn-api /organisations 201"));
  await orgListSurfaces(flow, page, orgLink);

  const ownerId = profileIdOf(MUSUBI_ORG.owner.handle);
  await flow.step("invite the member through the API", async () => {
    const url = `${ORIGINS.osnApi}/organisations/${org.handle}/invites/${member.handle}`;
    const response = await page.context().request.post(url, {
      headers: { Authorization: `Bearer ${token}`, Origin: ORIGINS.musubi },
      data: { role: "member" },
    });
    flow.recordRequest("POST", url, response.status());
    expect(response.status(), "invite member").toBe(201);
  });
  const orgId = orgIdOf(org.handle);
  const invited = inviteTo(orgId, member.profileId);
  flow.check(
    "invite: a member invite, open for the shared lifetime",
    `member member ${ORGANISATION_INVITE_LIFETIME_SECONDS}s`,
    described(invited),
  );
  flow.check("invite: sent by the owner", true, invited?.invited_by === ownerId);
  flow.check(
    "invite: no member row before the member joins",
    "none",
    roleIn(orgId, member.profileId),
  );
  const inviteMail = await flow.step("the invite email reaches the member", () =>
    lastMail(member.email, INVITE_SUBJECT, org.handle),
  );
  flow.check(
    "invite email: names the organisation and the invited profile by handle",
    true,
    (inviteMail?.text ?? "").includes(
      `invited your profile @${member.handle} to join @${org.handle} `,
    ),
  );
  flow.check(
    "invite email: no free-text organisation name",
    false,
    [inviteMail?.subject, inviteMail?.text, inviteMail?.html].join("\n").includes(org.name),
  );
  await flow.step("the member joins, written as osn-api's accept writes it", async () => {
    writeRow(
      DB_FILES.osn,
      "INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) SELECT ?, organisation_id, profile_id, role, ? FROM organisation_invites WHERE organisation_id = ? AND profile_id = ? AND kind = 'member'",
      org.memberMembershipId,
      suiteSeconds(),
      orgId,
      member.profileId,
    );
    writeRow(
      DB_FILES.osn,
      "DELETE FROM organisation_invites WHERE organisation_id = ? AND profile_id = ?",
      orgId,
      member.profileId,
    );
  });

  await flow.step("open the organisation", async () => {
    await orgLink.click();
    await expect(page).toHaveURL(`${ORIGINS.musubi}/organisations/${org.handle}`);
    await expect(page.getByRole("heading", { level: 1, name: org.name })).toBeVisible();
    await expect(page.getByText(`@${member.handle}`, { exact: true })).toBeVisible();
  });
  flow.check(
    "header names the organisation",
    org.name,
    (await page.getByRole("heading", { level: 1 }).textContent()) ?? "",
  );
  flow.check("tab names the organisation", `${org.name} · Musubi`, await page.title());
  flow.check(
    "header shows the handle",
    true,
    await page.getByText(`@${org.handle}`, { exact: true }).isVisible(),
  );
  flow.check(
    "member row shows the display name",
    true,
    await page.getByText(member.name, { exact: true }).isVisible(),
  );
  flow.check(
    "Remove offered on the member's row only",
    1,
    await page.getByRole("button", { name: /^Remove/ }).count(),
  );
  await orgRosterSurfaces(flow, page, member.name);

  const editDialog = page.getByRole("dialog", { name: "Edit organisation" });
  await flow.step("fill the edit dialog", async () => {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(editDialog.getByLabel("Name", { exact: true })).toBeFocused();
    await editDialog.getByLabel("Name", { exact: true }).fill(org.renamed);
  });
  await orgEditDialogSurfaces(flow, page);
  const orgUrl = `${ORIGINS.osnApi}/organisations/${org.handle}`;
  const saveHeld = holdMethod("PATCH");
  await page.route(orgUrl, saveHeld.handler);
  try {
    await flow.step("rename the organisation: Save waits on the PATCH", async () => {
      await editDialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(editDialog.getByRole("button", { name: "Saving…" })).toBeVisible();
    });
    await busyButtonHeld(
      flow,
      editDialog.getByRole("button", { name: "Saving…" }),
      "Saving…",
      "save busy",
    );
  } finally {
    saveHeld.release();
    await page.unroute(orgUrl, saveHeld.handler);
  }
  await flow.step("rename the organisation", async () => {
    await expect(page.getByRole("heading", { level: 1, name: org.renamed })).toBeVisible();
  });
  const saved = queryOne<{ name: string; created_at: number }>(
    DB_FILES.osn,
    "SELECT name, created_at FROM organisations WHERE handle = ?",
    org.handle,
  );
  flow.check("organisation renamed in the database", org.renamed, saved?.name ?? "");
  const savedMain = page.getByRole("main");
  flow.check(
    "owner: Edit and Delete still offered after the save",
    "1 1",
    [
      await savedMain.getByRole("button", { name: "Edit", exact: true }).count(),
      await savedMain.getByRole("button", { name: "Delete", exact: true }).count(),
    ].join(" "),
  );
  flow.check("tab follows the rename", `${org.renamed} · Musubi`, await page.title());
  flow.check("organisation row on the suite clock", true, onSuiteClock(saved?.created_at));

  const connectUrl = `${ORIGINS.osnApi}/graph/connections/${member.handle}`;
  const sentRequests = () => flow.count(`POST osn-api /graph/connections/${member.handle} `);
  const suggestion = page
    .getByRole("main")
    .getByText(`@${member.handle}`, { exact: true })
    .locator("xpath=ancestor::div[.//button][1]");
  const suggestionsUrl = `${ORIGINS.osnApi}/recommendations/connections`;
  const suggestionReads = () => flow.count("GET osn-api /recommendations/connections ");
  const suggestionsAnswered = () =>
    page.waitForResponse(
      (response) =>
        response.url().startsWith(suggestionsUrl) && response.request().method() === "GET",
    );
  const discoverLink = page.getByRole("link", { name: "Discover" }).first();
  await flow.step("hover Discover: its suggestions are read before any click", async () => {
    const answered = suggestionsAnswered();
    await discoverLink.hover();
    await answered;
    await expect.poll(suggestionReads).toBe(1);
  });
  flow.check("hovering Discover reads its suggestions", 1, suggestionReads());
  await flow.step("open Discover, the member suggested", async () => {
    const answered = suggestionsAnswered();
    await discoverLink.click();
    await expect(suggestion.getByRole("button", { name: "Connect" })).toBeVisible();
    await answered;
    await expect.poll(suggestionReads).toBe(2);
  });
  flow.check("the visit reads them again behind the hovered ones", 2, suggestionReads());
  const discoverHeld = holdMethod("POST");
  await page.route(connectUrl, discoverHeld.handler);
  const isSuggestions = (url: URL) => url.href.startsWith(suggestionsUrl);
  const discoverReread = holdMethod("GET");
  await page.route(isSuggestions, discoverReread.handler);
  const suggestionsReread = page.waitForRequest(
    (request) => request.url().startsWith(suggestionsUrl) && request.method() === "GET",
  );
  try {
    await onPhone(page, async () => {
      await phoneTall(
        flow,
        suggestion.getByRole("button", { name: "Connect" }),
        "discover connect",
      );
      await flow.step("connect from Discover: Connect waits on the POST", async () => {
        await suggestion.getByRole("button", { name: "Connect" }).click();
        await expect(suggestion.getByRole("button", { name: "Sending…" })).toBeVisible();
      });
      const sending = suggestion.getByRole("button", { name: "Sending…" });
      await busyButtonHeld(flow, sending, "Sending…", "discover connect busy");
      await phoneTall(flow, sending, "discover connect busy");
    });
  } finally {
    discoverHeld.release();
    await page.unroute(connectUrl, discoverHeld.handler);
  }
  let cardsWhileHeld = -1;
  try {
    await flow.step("connect from Discover", async () => {
      await expect(page.getByText(`Request sent to @${member.handle}`)).toBeVisible();
      await suggestionsReread;
      await expect(suggestion).toHaveCount(0);
      cardsWhileHeld = await suggestion.count();
    });
  } finally {
    discoverReread.release();
    await page.unroute(isSuggestions, discoverReread.handler);
  }
  flow.check("discover: the card leaves before the suggestions are read again", 0, cardsWhileHeld);
  flow.check("Discover sent one request", 1, sentRequests());

  await flow.step("withdraw the request through the API", async () => {
    const response = await page.context().request.delete(connectUrl, {
      headers: { Authorization: `Bearer ${token}`, Origin: ORIGINS.musubi },
    });
    flow.recordRequest("DELETE", connectUrl, response.status());
    expect(response.status(), "withdraw request").toBe(200);
  });

  const searchRow = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: `@${member.handle}` });
  const searchHeld = holdMethod("POST");
  const sentFromDiscover = sentRequests();
  await onPhone(page, async () => {
    await flow.step("find the member on /search", async () => {
      await page
        .locator('nav[aria-label="Primary"]')
        .getByRole("link", { name: "Search", exact: true })
        .click();
      const field = page.getByRole("searchbox", { name: "Search people and organisations" });
      await expect(field).toBeFocused();
      await field.fill(member.handle);
      await expect(searchRow.getByRole("button", { name: "Connect" })).toBeVisible();
    });
    await searchPagePhoneSurfaces(
      flow,
      page.getByRole("searchbox", { name: "Search people and organisations" }),
    );
    await phoneTall(flow, searchRow.getByRole("button", { name: "Connect" }), "search connect");
    await page.route(connectUrl, searchHeld.handler);
    try {
      await flow.step("connect from /search: Connect waits on the POST", async () => {
        await searchRow.getByRole("button", { name: "Connect" }).click();
        await expect(searchRow.getByRole("button", { name: "Sending…" })).toBeVisible();
      });
      const sending = searchRow.getByRole("button", { name: "Sending…" });
      await busyButtonHeld(flow, sending, "Sending…", "search connect busy");
      await phoneTall(flow, sending, "search connect busy");
    } finally {
      searchHeld.release();
      await page.unroute(connectUrl, searchHeld.handler);
    }
    await flow.step("connect from /search", async () => {
      await expect(searchRow.getByText("Requested", { exact: true })).toBeVisible();
    });
  });
  flow.check("/search sent one request", 1, sentRequests() - sentFromDiscover);

  await flow.step(
    "the member invites the owner to two organisations and offers a third, and the owner holds a fourth with the member in it",
    async () => {
      const at = suiteSeconds();
      writeRow(
        DB_FILES.osn,
        "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        offerOrg.id,
        offerOrg.handle,
        offerOrg.name,
        member.profileId,
        at - 2,
        at - 2,
      );
      writeMember(offerOrg.ownerMembershipId, offerOrg.id, member.profileId, "admin");
      writeMember(offerOrg.memberMembershipId, offerOrg.id, ownerId, "member");
      writeRow(
        DB_FILES.osn,
        "INSERT INTO organisation_invites (id, organisation_id, profile_id, invited_by, kind, role, created_at, expires_at) VALUES (?, ?, ?, ?, 'ownership', 'admin', ?, ?)",
        offerOrg.offerId,
        offerOrg.id,
        ownerId,
        member.profileId,
        at - 2,
        organisationInviteExpiresAt(at - 2),
      );
      writeInvite(declinedOrg.inviteId, declinedOrg.id, ownerId, member.profileId, at - 1);
      writeInvite(otherOrg.inviteId, otherOrg.id, ownerId, member.profileId, at);
      writeRow(
        DB_FILES.osn,
        "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        handoverOrg.id,
        handoverOrg.handle,
        handoverOrg.name,
        ownerId,
        at,
        at,
      );
      writeMember(handoverOrg.ownerMembershipId, handoverOrg.id, ownerId, "admin");
      writeMember(handoverOrg.memberMembershipId, handoverOrg.id, member.profileId, "member");
    },
  );

  const listReads = () => flow.count("GET osn-api /organisations ");
  const readsBefore = listReads();
  const listWatch = await watchPlaceholders(page);
  const listHeld = holdMethod("GET");
  await page.route(orgsUrl, listHeld.handler);
  let drawnWhileHeld = false;
  let busyWhileHeld = 0;
  try {
    await flow.step(
      "back to the organisations list: drawn at once, read again behind it",
      async () => {
        const sent = page.waitForRequest(
          (request) => request.url() === orgsUrl && request.method() === "GET",
        );
        await page.getByRole("link", { name: "Organisations" }).first().click();
        await sent;
        await expect(page.getByRole("link", { name: new RegExp(org.renamed) })).toBeVisible();
        drawnWhileHeld = true;
        busyWhileHeld = await page.locator('main [aria-busy="true"]').count();
        const shots = join(SCREENSHOT_DIR, "musubi-page-cache");
        mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: join(shots, "organisations-return.png") });
      },
    );
  } finally {
    listHeld.release();
    await page.unroute(orgsUrl, listHeld.handler);
  }
  await expect.poll(listReads).toBe(readsBefore + 1);
  flow.check("organisations: the list drawn while its read is held", true, drawnWhileHeld);
  flow.check("organisations: nothing marked busy while its read is held", 0, busyWhileHeld);
  flow.check("organisations: no placeholder on the return", false, await listWatch.seen());
  flow.check("organisations: the list read again behind it", 1, listReads() - readsBefore);

  const main = page.getByRole("main");
  const invites = page.getByRole("region", { name: "Invites" });
  const inviteCard = (handle: string) =>
    invites.getByRole("listitem").filter({ hasText: `@${handle} ` });
  const joinButton = page.getByRole("button", { name: `Join @${otherOrg.handle}`, exact: true });
  const declineButton = page.getByRole("button", {
    name: `Decline @${declinedOrg.handle}`,
    exact: true,
  });
  const offerInviteCard = invites
    .getByRole("listitem")
    .filter({ hasText: `offers you ownership of @${offerOrg.handle}` });
  await flow.step("the owner's invites drawn above the organisations", async () => {
    await expect(inviteCard(otherOrg.handle)).toBeVisible();
    await expect(inviteCard(declinedOrg.handle)).toBeVisible();
    await expect(offerInviteCard).toBeVisible();
    await shot(page, "invite-cards");
  });
  flow.check(
    "invites: each card names the inviter, the organisation and the role, newest first",
    [
      `@${member.handle} invited you to join @${otherOrg.handle} as a member`,
      `@${member.handle} invited you to join @${declinedOrg.handle} as a member`,
    ].join(" | "),
    (await invites.getByText(/ invited you to join /).allTextContents()).join(" | "),
  );
  await onPhone(page, async () => {
    await phoneTall(flow, joinButton, "invite join");
    await phoneTall(flow, declineButton, "invite decline");
    await flow.step("surfaces: shoot the invite cards on a phone", () =>
      shot(page, "invite-cards-phone"),
    );
  });

  await flow.step("decline the invite to one organisation", async () => {
    await declineButton.click();
    await expect(inviteCard(declinedOrg.handle)).toHaveCount(0);
  });
  flow.check(
    "decline answered",
    true,
    flow.saw(`POST osn-api /organisations/${declinedOrg.handle}/invite-decline 200`),
  );
  flow.check("decline: the invite is gone", "none", described(inviteTo(declinedOrg.id, ownerId)));
  flow.check("decline: no member row", "none", roleIn(declinedOrg.id, ownerId));

  await flow.step("the member invites the owner to the declined organisation again", async () => {
    writeInvite(declinedOrg.reinviteId, declinedOrg.id, ownerId, member.profileId, suiteSeconds());
  });

  const otherOrgLink = page.getByRole("link", { name: new RegExp(otherOrg.name) });
  await flow.step("join the other; the list read behind it draws the new invite", async () => {
    await joinButton.click();
    await expect(page.getByText(`Joined ${otherOrg.name}`)).toBeVisible();
    await expect(otherOrgLink).toBeVisible();
    await expect(inviteCard(declinedOrg.handle)).toBeVisible();
  });
  flow.check(
    "join answered",
    true,
    flow.saw(`POST osn-api /organisations/${otherOrg.handle}/invite-accept 200`),
  );
  flow.check("join: a member row with the invite's role", "member", roleIn(otherOrg.id, ownerId));
  flow.check("join: the invite is spent", "none", described(inviteTo(otherOrg.id, ownerId)));

  const noLongerOpen = invites.getByText("This invite is no longer open.", { exact: true });
  await flow.step("join an invite withdrawn since its card was drawn", async () => {
    writeRow(DB_FILES.osn, "DELETE FROM organisation_invites WHERE id = ?", declinedOrg.reinviteId);
    await page.getByRole("button", { name: `Join @${declinedOrg.handle}`, exact: true }).click();
    await expect(inviteCard(declinedOrg.handle)).toHaveCount(0);
    await expect(noLongerOpen).toBeVisible();
    await shot(page, "invite-no-longer-open");
  });
  flow.check(
    "withdrawn invite: the join answered 404",
    true,
    flow.saw(`POST osn-api /organisations/${declinedOrg.handle}/invite-accept 404`),
  );
  flow.check("withdrawn invite: no member row", "none", roleIn(declinedOrg.id, ownerId));

  const offerOrgLink = page.getByRole("link", { name: new RegExp(offerOrg.name) });
  await flow.step("accept the offer of an organisation", async () => {
    await page.getByRole("button", { name: `Accept @${offerOrg.handle}`, exact: true }).click();
    await expect(page.getByText(`You now own ${offerOrg.name}`)).toBeVisible();
    await expect(offerOrgLink).toBeVisible();
    await expect(invites).toHaveCount(0);
  });
  flow.check(
    "offer accepted",
    true,
    flow.saw(`POST osn-api /organisations/${offerOrg.handle}/invite-accept 200`),
  );
  flow.check(
    "offer accepted: the owner owns it, as an admin",
    "true admin",
    `${ownerIdOf(offerOrg.id) === ownerId} ${roleIn(offerOrg.id, ownerId)}`,
  );
  flow.check(
    "offer accepted: the offer is spent",
    "none",
    described(inviteTo(offerOrg.id, ownerId)),
  );
  flow.check("invites: the section leaves with its last card", 0, await invites.count());
  await flow.step(
    "open the organisation just taken: Hand over on the former owner's row",
    async () => {
      await offerOrgLink.click();
      await expect(page.getByRole("heading", { level: 1, name: offerOrg.name })).toBeVisible();
      await expect(
        page.getByRole("button", { name: `Hand over to @${member.handle}`, exact: true }),
      ).toBeVisible();
      await page.getByRole("link", { name: "Organisations" }).first().click();
      await expect(otherOrgLink).toBeVisible();
    },
  );

  const leave = main.getByRole("button", { name: "Leave", exact: true });
  const leaveSheet = page.getByRole("dialog", { name: `Leave ${otherOrg.name}?`, exact: true });
  await flow.step("open the organisation just joined", async () => {
    await otherOrgLink.click();
    await expect(page.getByRole("heading", { level: 1, name: otherOrg.name })).toBeVisible();
    await expect(leave).toBeVisible();
  });
  flow.check(
    "member: Leave offered, and no Edit, Delete or Hand over",
    "1 0 0 0",
    [
      await leave.count(),
      await main.getByRole("button", { name: "Edit", exact: true }).count(),
      await main.getByRole("button", { name: "Delete", exact: true }).count(),
      await main.getByRole("button", { name: /^Hand over/ }).count(),
    ].join(" "),
  );
  await flow.step("leave: the sheet asks first, and Cancel keeps the membership", async () => {
    await leave.click();
    await expect(leaveSheet).toBeVisible();
    await expect(leaveSheet.getByText("An admin will need to invite you again.")).toBeVisible();
    await expect(leaveSheet.getByRole("button", { name: "Cancel" })).toBeFocused();
    await shot(page, "leave-sheet");
    await leaveSheet.getByRole("button", { name: "Cancel" }).click();
    await expect(leaveSheet).toBeHidden();
  });
  flow.check(
    "leave: Cancel sent nothing",
    0,
    flow.count(`POST osn-api /organisations/${otherOrg.handle}/leave `),
  );
  flow.check("leave: Cancel keeps the member row", "member", roleIn(otherOrg.id, ownerId));
  await flow.step("leave the organisation", async () => {
    await leave.click();
    await leaveSheet.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(page).toHaveURL(`${ORIGINS.musubi}/organisations`);
    await expect(page.getByText(`Left ${otherOrg.name}`)).toBeVisible();
    await expect(otherOrgLink).toHaveCount(0);
  });
  flow.check(
    "leave answered",
    true,
    flow.saw(`POST osn-api /organisations/${otherOrg.handle}/leave 200`),
  );
  flow.check("leave: the member row is gone", "none", roleIn(otherOrg.id, ownerId));

  const handoverLink = page.getByRole("link", { name: new RegExp(handoverOrg.name) });
  const handOver = page.getByRole("button", {
    name: `Hand over to @${member.handle}`,
    exact: true,
  });
  const handOverSheet = page.getByRole("dialog", {
    name: `Offer @${handoverOrg.handle} to @${member.handle}?`,
    exact: true,
  });
  const sendOffer = handOverSheet.getByRole("button", { name: "Send offer", exact: true });
  const offerCard = page.getByRole("heading", {
    name: `Offer sent to @${member.handle}`,
    exact: true,
  });
  const handoverUrl = `${ORIGINS.osnApi}/organisations/${handoverOrg.handle}`;
  const handoverReads = () => flow.count(`GET osn-api /organisations/${handoverOrg.handle} `);
  const listLink = page.getByRole("link", { name: "Organisations" }).first();
  await flow.step("open the organisation the owner holds with the member", async () => {
    await handoverLink.click();
    await expect(page.getByRole("heading", { level: 1, name: handoverOrg.name })).toBeVisible();
    await expect(handOver).toBeVisible();
  });
  flow.check(
    "owner: no Leave, and Delete offered",
    "0 1",
    `${await leave.count()} ${await main.getByRole("button", { name: "Delete", exact: true }).count()}`,
  );
  flow.check(
    "owner: Hand over on the member's row only",
    1,
    await main.getByRole("button", { name: /^Hand over to / }).count(),
  );
  await onPhone(page, async () => {
    await phoneTall(flow, handOver, "hand over");
    await flow.step("surfaces: shoot the owner's roster on a phone", () =>
      shot(page, "hand-over-row-phone"),
    );
  });
  await flow.step("hand over: the sheet asks first", async () => {
    await handOver.click();
    await expect(handOverSheet).toBeVisible();
    await expect(
      handOverSheet.getByText("They become owner when they accept. You stay an admin."),
    ).toBeVisible();
    await shot(page, "hand-over-sheet");
  });
  const readsBeforeOffer = handoverReads();
  await flow.step("hand over: Send offer", async () => {
    await sendOffer.click();
    await expect(handOverSheet).toBeHidden();
    await expect(offerCard).toBeVisible();
    await shot(page, "offer-card");
  });
  flow.check(
    "offer: the card drawn from the offer's answer, with no read of the organisation",
    0,
    handoverReads() - readsBeforeOffer,
  );
  flow.check(
    "offer answered",
    true,
    flow.saw(
      `POST osn-api /organisations/${handoverOrg.handle}/ownership-offer/${member.handle} 201`,
    ),
  );
  const offered = inviteTo(handoverOrg.id, member.profileId);
  flow.check(
    "offer: an ownership row at admin, open for the shared lifetime",
    `ownership admin ${ORGANISATION_INVITE_LIFETIME_SECONDS}s`,
    described(offered),
  );
  flow.check("offer: sent by the owner", true, offered?.invited_by === ownerId);
  flow.check("offer: ownership has not moved", true, ownerIdOf(handoverOrg.id) === ownerId);
  flow.check("offer: Hand over hidden while the offer stands", 0, await handOver.count());
  const offerMail = await flow.step("the offer email reaches the member", () =>
    lastMail(member.email, OFFER_SUBJECT, handoverOrg.handle),
  );
  flow.check(
    "offer email: names the organisation and the offered profile by handle",
    true,
    (offerMail?.text ?? "").includes(
      `offers your profile @${member.handle} ownership of @${handoverOrg.handle} `,
    ),
  );
  flow.check(
    "offer email: no free-text organisation name",
    false,
    [offerMail?.subject, offerMail?.text, offerMail?.html].join("\n").includes(handoverOrg.name),
  );

  const readBack = await flow.step(
    "away and back: the owner's page reads the standing offer with the organisation",
    async () => {
      await listLink.click();
      await expect(handoverLink).toBeVisible();
      const answered = page.waitForResponse(
        (response) => response.url() === handoverUrl && response.request().method() === "GET",
      );
      await handoverLink.click();
      const body = (await (await answered).json()) as {
        offer?: { kind: string; invitee: { handle: string } };
      };
      await expect(offerCard).toBeVisible();
      return body.offer ? `${body.offer.kind} @${body.offer.invitee.handle}` : "none";
    },
  );
  flow.check("return: osn-api still holds the offer", `ownership @${member.handle}`, readBack);
  flow.check("return: Hand over still hidden", 0, await handOver.count());

  await flow.step("withdraw the offer", async () => {
    await page.getByRole("button", { name: "Withdraw offer", exact: true }).click();
    await expect(offerCard).toHaveCount(0);
    await expect(handOver).toBeVisible();
  });
  flow.check(
    "withdraw answered",
    true,
    flow.saw(`DELETE osn-api /organisations/${handoverOrg.handle}/invites/${member.handle} 200`),
  );
  flow.check(
    "withdraw: the offer row is gone",
    "none",
    described(inviteTo(handoverOrg.id, member.profileId)),
  );

  await flow.step("hand over again", async () => {
    await handOver.click();
    await sendOffer.click();
    await expect(offerCard).toBeVisible();
  });
  await flow.step("withdraw an offer gone since its card was drawn", async () => {
    writeRow(
      DB_FILES.osn,
      "DELETE FROM organisation_invites WHERE organisation_id = ? AND profile_id = ? AND kind = 'ownership'",
      handoverOrg.id,
      member.profileId,
    );
    await page.getByRole("button", { name: "Withdraw offer", exact: true }).click();
    await expect(offerCard).toHaveCount(0);
    await expect(handOver).toBeVisible();
  });
  flow.check(
    "gone offer: the withdraw answered 404",
    true,
    flow.saw(`DELETE osn-api /organisations/${handoverOrg.handle}/invites/${member.handle} 404`),
  );
  flow.check(
    "gone offer: no refusal line",
    0,
    await main.getByText(/^Couldn't withdraw the offer/).count(),
  );
  await flow.step("hand over a third time", async () => {
    await handOver.click();
    await sendOffer.click();
    await expect(offerCard).toBeVisible();
  });
  flow.check(
    "one offer sent each time",
    3,
    flow.count(
      `POST osn-api /organisations/${handoverOrg.handle}/ownership-offer/${member.handle} `,
    ),
  );
  await flow.step("the member accepts, written as osn-api's accept writes it", async () => {
    writeRow(
      DB_FILES.osn,
      "UPDATE organisations SET owner_id = ?, owner_inherited_at = NULL, updated_at = ? WHERE id = ? AND owner_id = ?",
      member.profileId,
      suiteSeconds(),
      handoverOrg.id,
      ownerId,
    );
    writeRow(
      DB_FILES.osn,
      "UPDATE organisation_members SET role = 'admin' WHERE organisation_id = ? AND profile_id = ?",
      handoverOrg.id,
      member.profileId,
    );
    writeRow(
      DB_FILES.osn,
      "DELETE FROM organisation_invites WHERE organisation_id = ? AND profile_id = ? AND kind = 'ownership'",
      handoverOrg.id,
      member.profileId,
    );
  });
  await flow.step("away and back: the former owner reads as an admin", async () => {
    await listLink.click();
    await expect(handoverLink).toBeVisible();
    await handoverLink.click();
    await expect(page.getByRole("heading", { level: 1, name: handoverOrg.name })).toBeVisible();
    await expect(leave).toBeVisible();
    await expect(main.getByText("Admin", { exact: true })).toHaveCount(2);
  });
  flow.check(
    "former owner: Leave and Edit offered; no Delete, Hand over or offer",
    "1 1 0 0 0",
    [
      await leave.count(),
      await main.getByRole("button", { name: "Edit", exact: true }).count(),
      await main.getByRole("button", { name: "Delete", exact: true }).count(),
      await main.getByRole("button", { name: /^Hand over/ }).count(),
      await offerCard.count(),
    ].join(" "),
  );
  flow.check("former owner: an admin row", "admin", roleIn(handoverOrg.id, ownerId));
  const handoverLeaveSheet = page.getByRole("dialog", {
    name: `Leave ${handoverOrg.name}?`,
    exact: true,
  });
  await flow.step("the former owner leaves", async () => {
    await leave.click();
    await handoverLeaveSheet.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(page).toHaveURL(`${ORIGINS.musubi}/organisations`);
    await expect(handoverLink).toHaveCount(0);
  });
  flow.check(
    "former owner's leave answered",
    true,
    flow.saw(`POST osn-api /organisations/${handoverOrg.handle}/leave 200`),
  );
  flow.check("former owner: no member row left", "none", roleIn(handoverOrg.id, ownerId));
  flow.check(
    "the organisation stays with the member who accepted",
    true,
    ownerIdOf(handoverOrg.id) === member.profileId,
  );

  await flow.step("make the member an admin through the API", async () => {
    const url = `${ORIGINS.osnApi}/organisations/${org.handle}/members/${member.handle}`;
    const response = await page.context().request.patch(url, {
      headers: { Authorization: `Bearer ${token}`, Origin: ORIGINS.musubi },
      data: { role: "admin" },
    });
    flow.recordRequest("PATCH", url, response.status());
    expect(response.status(), "make admin").toBe(200);
  });

  const orgMain = page.getByRole("main");
  const orgWatch = await watchPlaceholders(page);
  await flow.step("back to the organisation", async () => {
    await orgLink.click();
    await expect(page.getByRole("heading", { level: 1, name: org.renamed })).toBeVisible();
    await expect(page.getByText(`@${member.handle}`, { exact: true })).toBeVisible();
    await expect(orgMain.getByText("Admin", { exact: true })).toHaveCount(2);
  });
  flow.check("organisation: no placeholder on the return", false, await orgWatch.seen());
  const remove = page.getByRole("button", { name: `Remove @${member.handle}`, exact: true });
  flow.check(
    "owner: Remove offered on an admin's row, and not on the owner's own",
    `1 0`,
    `${await remove.count()} ${await page.getByRole("button", { name: `Remove @${MUSUBI_ORG.owner.handle}` }).count()}`,
  );

  const browserDialogs: string[] = [];
  page.on("dialog", (dialog) => {
    browserDialogs.push(dialog.type());
    void dialog.dismiss();
  });
  const removeSheet = page.getByRole("dialog", {
    name: `Remove ${member.name} from ${org.renamed}?`,
    exact: true,
  });
  await flow.step("remove the admin: the sheet asks first, and Cancel leaves it", async () => {
    await remove.click();
    await expect(removeSheet).toBeVisible();
    await expect(removeSheet.getByRole("button", { name: "Cancel" })).toBeFocused();
    await shot(page, "remove-member-sheet");
    await removeSheet.getByRole("button", { name: "Cancel" }).click();
    await expect(removeSheet).toBeHidden();
    await expect(remove).toBeFocused();
  });
  flow.check(
    "remove: Cancel removed nobody",
    0,
    flow.count(`DELETE osn-api /organisations/${org.handle}/members/${member.handle} `),
  );

  const memberUrl = `${ORIGINS.osnApi}/organisations/${org.handle}/members/${member.handle}`;
  const removeHeld = holdMethod("DELETE");
  await page.route(memberUrl, removeHeld.handler);
  const removing = page.getByRole("button", { name: `Removing @${member.handle}`, exact: true });
  try {
    await flow.step(
      "remove the admin: the sheet's Remove, then the row waits on the DELETE",
      async () => {
        await remove.click();
        await removeSheet.getByRole("button", { name: "Remove", exact: true }).click();
        await expect(removing).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveCount(0);
      },
    );
    flow.check(
      "remove busy: unavailable while its request runs",
      "true",
      (await removing.getAttribute("aria-disabled")) ?? "",
    );
    await removing.click({ force: true });
  } finally {
    removeHeld.release();
    await page.unroute(memberUrl, removeHeld.handler);
  }

  await flow.step("remove the member", async () => {
    await expect(page.getByText(`Removed @${member.handle}`)).toBeVisible();
    await expect(page.getByText(`@${member.handle}`, { exact: true })).toHaveCount(0);
  });
  flow.check(
    "member removed by handle",
    true,
    flow.saw(`DELETE osn-api /organisations/${org.handle}/members/${member.handle} 200`),
  );
  flow.check(
    "remove busy: a press while it ran sent nothing more",
    1,
    flow.count(`DELETE osn-api /organisations/${org.handle}/members/${member.handle} `),
  );
  flow.check("one member row left (the owner)", 1, memberRows());

  await flow.step("open an organisation the owner is not in, from search", async () => {
    const search = page.getByRole("combobox", { name: "Search people and organisations" });
    const option = page.getByRole("option", {
      name: `${otherOrg.name}, @${otherOrg.handle}, open organisation`,
    });
    await search.fill("e2e_other");
    await expect(option).toBeVisible();
    await search.press("Escape");
    flow.check("search: Escape empties the rail's field", "", await search.inputValue());
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await search.fill("e2e_other");
    await expect(option).toBeVisible();
    const field = await search.boundingBox();
    if (!field) throw new Error("the rail's search field has no box");
    await search.click({ position: { x: field.width - 7, y: field.height / 2 } });
    flow.check("search: the clear × empties the rail's field", "", await search.inputValue());
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await search.fill("@e2e_other");
    flow.check(
      "search: a pasted leading @ drops from the rail's field",
      "e2e_other",
      await search.inputValue(),
    );
    await expect(option).toBeVisible();
    await searchSurfaces(flow, page, option, otherOrg.name);
    await search.press("ArrowDown");
    await search.press("Enter");
    await expect(page).toHaveURL(`${ORIGINS.musubi}/organisations/${otherOrg.handle}`);
    await expect(page.getByRole("heading", { level: 1, name: otherOrg.name })).toBeVisible();
    await expect(page.getByText(MEMBERS_ONLY)).toBeVisible();
  });
  flow.check(
    "not a member: no Edit, Delete or Remove",
    0,
    await page
      .getByRole("main")
      .getByRole("button", { name: /^(Edit|Delete|Remove\b)/ })
      .count(),
  );
  flow.check(
    "roster refused to a non-member",
    true,
    flow.saw(`GET osn-api /organisations/${otherOrg.handle}/members 403`),
  );

  const staleRefusals = await flow.step(
    "go back to the organisation while its roster loads",
    async () => {
      const roster = `${ORIGINS.osnApi}/organisations/${org.handle}/members`;
      const release = await hold(page, roster);
      await page.goBack();
      await expect(page.getByRole("heading", { level: 1, name: org.renamed })).toBeVisible();
      const shown = await page.getByText(MEMBERS_ONLY).count();
      release();
      await expect(
        page.getByRole("main").getByText(`@${MUSUBI_ORG.owner.handle}`, { exact: true }),
      ).toBeVisible();
      await page.unroute(roster);
      return shown;
    },
  );
  flow.check("no stale roster refusal while the roster loads", 0, staleRefusals);

  const subscribed = await flow.step("turn the organisation's subscription on", async () => {
    await subscribe(billingRef(orgId));
    return holdsVendorPro(billingRef(orgId));
  });
  flow.check("the organisation is billed before the delete", true, subscribed);
  await flow.step("delete the organisation", async () => {
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Delete this organisation?" })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(page).toHaveURL(`${ORIGINS.musubi}/organisations`);
  });
  flow.check(
    "organisation gone from the database",
    0,
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT count(*) AS n FROM organisations WHERE handle = ?",
      org.handle,
    )?.n ?? -1,
  );
  const forget = await flow.step("osn-api forgets the organisation's billing", async () => {
    await expect.poll(async () => (await forgottenRefs()).includes(billingRef(orgId))).toBe(true);
    await expect.poll(() => queuedForgets(orgId)).toBe(0);
    return {
      sent: (await forgottenRefs()).includes(billingRef(orgId)),
      queued: queuedForgets(orgId),
    };
  });
  flow.check("billing forget sent for the deleted organisation", true, forget.sent);
  flow.check("no billing forget left queued for it", 0, forget.queued);
  flow.check(
    "the billing Worker no longer bills the deleted organisation",
    false,
    await holdsVendorPro(billingRef(orgId)),
  );
  flow.check(
    "remove and delete asked in the app's sheets, no browser dialog",
    "",
    browserDialogs.join(", "),
  );

  const staleWatch = await watchPlaceholders(page);
  await flow.step("follow the stale link back", async () => {
    await page.goBack();
    await expect(page).toHaveURL(`${ORIGINS.musubi}/organisations/${org.handle}`);
    await expect(page.getByText("Organisation not found.")).toBeVisible();
  });
  flow.check("stale link: a first load, with a placeholder", true, await staleWatch.seen());
  flow.check(
    "deleted organisation answers 404",
    true,
    flow.saw(`GET osn-api /organisations/${org.handle} 404`),
  );

  const staleNotFound = await flow.step("follow a link to a handle the API refuses", async () => {
    const lookup = `${ORIGINS.osnApi}/organisations/${BAD_HANDLE}`;
    const release = await hold(page, lookup);
    await page.evaluate((href) => {
      const link = document.createElement("a");
      link.href = href;
      link.id = "e2e-bad-handle-link";
      link.textContent = "Malformed organisation link";
      link.style.cssText = "position:fixed;top:0;left:0;z-index:2147483647;background:white";
      document.body.append(link);
    }, `/organisations/${BAD_HANDLE}`);
    await page.getByRole("link", { name: "Malformed organisation link" }).click();
    await expect(page).toHaveURL(`${ORIGINS.musubi}/organisations/${BAD_HANDLE}`);
    const shown = await page.getByText("Organisation not found.").count();
    release();
    await expect(page.getByText("This organisation could not be loaded.")).toBeVisible();
    await page.unroute(lookup);
    await page.evaluate(() => document.getElementById("e2e-bad-handle-link")?.remove());
    return shown;
  });
  flow.check("no stale not-found while the next organisation loads", 0, staleNotFound);
  flow.check(
    "malformed handle refused",
    true,
    flow.saw(`GET osn-api /organisations/${BAD_HANDLE} 422`),
  );

  flow.check("profiles listed once", 1, flow.count("GET osn-api /profiles/list "));
  flow.check("token granted once", 1, flow.count("POST osn-api /token "));

  await authorizeDeadSurfaces(flow, page);
  flow.check(
    "no Content-Security-Policy message on a Musubi page",
    "",
    flow.cspMessages(ORIGINS.musubi).join("\n"),
  );
});
