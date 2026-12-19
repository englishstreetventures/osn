import { Temporal } from "@shared/temporal";
import { describe, expect, it } from "vitest";

import {
  type OrganisationInviteData,
  type OrganisationOwnershipOfferData,
  renderTemplate,
} from "../src/templates";

const invite: OrganisationInviteData = {
  instanceName: "Acme",
  organisationHandle: "adaco",
  invitedHandle: "grace",
  inviterHandle: "ada",
  role: "member",
  joinUrl: "https://app.example.test/organisations",
  expiresAt: Temporal.Instant.from("2027-01-09T14:05:00Z").epochMilliseconds / 1_000,
};

const offer: OrganisationOwnershipOfferData = {
  instanceName: "Acme",
  organisationHandle: "adaco",
  offeredHandle: "grace",
  ownerHandle: "ada",
  acceptUrl: "https://app.example.test/organisations",
  expiresAt: Temporal.Instant.from("2027-01-09T14:05:00Z").epochMilliseconds / 1_000,
};

describe("organisation-invite", () => {
  it("names who invited which of the reader's profiles to which organisation, by handle", () => {
    const out = renderTemplate("organisation-invite", invite);
    expect(out.text).toContain("@ada");
    expect(out.text).toContain("@grace");
    expect(out.text).toContain("@adaco");
    expect(out.text).toContain("as a member");
  });

  it("says an admin invite grants admin", () => {
    const out = renderTemplate("organisation-invite", { ...invite, role: "admin" });
    expect(out.text).toContain("as an admin");
  });

  it("carries the link to join and the date it closes", () => {
    const out = renderTemplate("organisation-invite", invite);
    expect(out.text).toContain("https://app.example.test/organisations");
    expect(out.text).toContain("9 January 2027");
    expect(out.html).toContain('href="https://app.example.test/organisations"');
  });

  it("carries no text an admin wrote: the subject is fixed", () => {
    const out = renderTemplate("organisation-invite", invite);
    expect(out.subject).toBe("You're invited to an organisation on Acme");
  });

  it("escapes the handles in its HTML", () => {
    const out = renderTemplate("organisation-invite", {
      ...invite,
      organisationHandle: "<b>",
      inviterHandle: "a&b",
    });
    expect(out.html).toContain("@&lt;b&gt;");
    expect(out.html).toContain("@a&amp;b");
    expect(out.html).not.toContain("<b>");
  });
});

describe("organisation-ownership-offer", () => {
  it("names the owner, the organisation and which of the reader's profiles it is offered to", () => {
    const out = renderTemplate("organisation-ownership-offer", offer);
    expect(out.text).toContain("@ada");
    expect(out.text).toContain("@grace");
    expect(out.text).toContain("@adaco");
  });

  it("says nothing changes until the reader accepts, and that the owner stays an admin", () => {
    const out = renderTemplate("organisation-ownership-offer", offer);
    expect(out.text).toContain("Nothing changes unless you accept");
    expect(out.text).toContain("stays an admin");
  });

  it("carries the link and the date the offer closes", () => {
    const out = renderTemplate("organisation-ownership-offer", offer);
    expect(out.text).toContain("https://app.example.test/organisations");
    expect(out.text).toContain("9 January 2027");
  });

  it("carries no text the organisation's members wrote: the subject is fixed", () => {
    const out = renderTemplate("organisation-ownership-offer", offer);
    expect(out.subject).toBe("You're offered an organisation on Acme");
  });
});
