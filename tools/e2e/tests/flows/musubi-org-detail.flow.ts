import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { billingRef, DB_FILES, MUSUBI_ORG, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { watchPlaceholders } from "../support/draw-watch";
import {
  expect,
  holdMethod,
  onSuiteClock,
  queryOne,
  signInToMusubiAsDev,
  test,
} from "../support/fixtures";
import {
  authorizeDeadSurfaces,
  busyButtonHeld,
  onPhone,
  orgCreateDialogSurfaces,
  orgEditDialogSurfaces,
  orgListSurfaces,
  orgRosterSurfaces,
  phoneTall,
  searchSurfaces,
} from "../support/musubi-surfaces";
import { holdOverlay } from "../support/overlay-frames";

const { org, member, otherOrg } = MUSUBI_ORG;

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
  const calls = (await (await fetch(`${ORIGINS.billing}/__e2e/billing/calls`)).json()) as Array<{
    method: string;
    ref: string;
  }>;
  return calls.filter((call) => call.method === "forget").map((call) => call.ref);
}

async function billed(ref: string): Promise<boolean> {
  const response = await fetch(`${ORIGINS.billing}/check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([ref, "vendor_pro"]),
  });
  const answer = (await response.json()) as { ok: boolean; allowed?: boolean };
  return answer.ok && answer.allowed === true;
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

  await flow.step("add a member through the API", async () => {
    const url = `${ORIGINS.osnApi}/organisations/${org.handle}/members/${member.handle}`;
    const response = await page.context().request.post(url, {
      headers: { Authorization: `Bearer ${token}`, Origin: ORIGINS.musubi },
      data: { role: "member" },
    });
    flow.recordRequest("POST", url, response.status());
    expect(response.status(), "add member").toBe(201);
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
      await page
        .getByRole("searchbox", { name: "Search people and organisations" })
        .fill(member.handle);
      await expect(searchRow.getByRole("button", { name: "Connect" })).toBeVisible();
    });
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
    const shots = join(SCREENSHOT_DIR, "musubi-org-detail");
    mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: join(shots, "remove-member-sheet.png") });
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
    await search.fill("e2e_other");
    const option = page.getByRole("option", {
      name: `${otherOrg.name}, @${otherOrg.handle}, open organisation`,
    });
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

  const orgId =
    queryOne<{ id: string }>(
      DB_FILES.osn,
      "SELECT id FROM organisations WHERE handle = ?",
      org.handle,
    )?.id ?? "";
  const subscribed = await flow.step("turn the organisation's subscription on", async () => {
    const response = await fetch(`${ORIGINS.billing}/__e2e/billing/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ref: billingRef(orgId), active: true }),
    });
    expect(response.status).toBe(204);
    return billed(billingRef(orgId));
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
    "the billing stand-in no longer bills the deleted organisation",
    false,
    await billed(billingRef(orgId)),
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
