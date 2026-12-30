import { describe, expect, it } from "vitest";

import source from "../src/guest-privacy-notice.astro?raw";

function template(text: string): string {
  const end = text.indexOf("---", 3);
  return end === -1 ? text : text.slice(end + 3);
}

const body = template(source);

function phrase(text: string): RegExp {
  return new RegExp(
    text
      .split(" ")
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+"),
  );
}

const LITERAL_EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;

describe("guest privacy notice", () => {
  it("hardcodes no email address", () => {
    expect(body).not.toMatch(LITERAL_EMAIL);
  });

  it("takes the operator's identity from the shared legal module", () => {
    expect(source).toContain("@shared/legal");
    expect(source).toContain("LEGAL_ENTITY.privacyEmail");
    expect(source).not.toContain("LEGAL_ENTITY.supportEmail");
  });

  it("gives a purpose and basis for each record it says it collects", () => {
    const start = body.indexOf("Why it is used, and on what basis");
    const end = body.indexOf("If a guest is bringing you");
    const why = body.slice(start, end).replace(/\s+/g, " ");
    expect(start).toBeGreaterThan(-1);
    for (const record of [
      "Meal choices and answers to your hosts’ questions",
      "When your household’s replies changed",
      "Which of you sent each reply",
      "Where you sit",
      "Gifts",
    ]) {
      expect(why).toContain(`<strong>${record}</strong>`);
    }
  });

  it("says how wedding emails are sent, stopped, started again and logged, and where a linked account's go", () => {
    const flat = body.replace(/\s+/g, " ");
    for (const text of [
      "<strong>Resend</strong>, in the United States",
      "We do not ask you to confirm an address before we send this wedding’s emails to it",
      "Every email has a link to stop",
      "we delete the address from every guest at the wedding who has it, in any spelling that we know reaches the same mailbox, unless the email went to a Musubi account. We keep a fingerprint of it, not the address itself",
      "You can add the address again under “Wedding emails” on your invitation",
      "Whoever adds it, the only email we then send there asks you to confirm that you want these emails, and we send no other unless you do",
      "a record of each email",
      "The wedding’s emails go to its email address instead",
      "remove the link and link again, and we ask your account’s address to confirm",
      "remove the link and save the address on your invitation again, and we ask that address",
    ]) {
      expect(flat).toMatch(phrase(text));
    }
  });

  it("says how often an address is asked to confirm, and what starts that again", () => {
    const flat = body.replace(/\s+/g, " ");
    expect(flat).toMatch(
      phrase(
        "three times at most, at least a week apart, or a day apart when you save the address on your invitation yourself",
      ),
    );
    expect(flat).toMatch(
      phrase(
        "That count starts again only when someone saves the address on an invitation, or links the Musubi account it belongs to",
      ),
    );
  });

  it("says an email follows a saved address, and what is kept of one that waits and of the day's counts", () => {
    const flat = body.replace(/\s+/g, " ");
    for (const text of [
      "When you save an address on your invitation, we usually email it within minutes to say so",
      "cannot go at once, we keep a note for up to three days so that we can send it later: which guest it is for and when, with no address in it",
      "we also count those we send it each day, under a fingerprint of it. We also count how many times your household saves an address each day, and each address under its fingerprint. A day’s counts are deleted when we next count an email on a later day",
    ]) {
      expect(flat).toMatch(phrase(text));
    }
  });

  it("says who sees a linked account's address, on what basis it is mailed, and that a stop outlasts the link", () => {
    const flat = body.replace(/\s+/g, " ");
    for (const text of [
      "Your hosts never see your Musubi account’s email address",
      "The basis for using it is your hosts’ legitimate interest",
      "still holds after you remove the link",
      "Your hosts cannot remove the link",
      "when you stop these emails, when you sign out everywhere or withdraw Cire’s access in Musubi",
      "how often we asked a stopped address to confirm",
      "We copy the address from your Musubi sign-in when you link, and when you sign in to Cire with the same Musubi profile, unless you have stopped these emails",
      "If you stop the emails to your account, we tell your hosts that you stopped these emails, but not your account’s address. The stop link stops emails to the address that email was sent to, wherever it is on the guest list. It stops every email about this wedding to your account",
      "If your invitation has a different address for you, it stays there, and we send nothing to it either. Another guest who has that address still gets their emails",
      "If we hold no address for your account, we use the one on your invitation",
      "they see only that your invitation is linked to an account. Your invitation does not show the address either",
    ]) {
      expect(flat).toMatch(phrase(text));
    }
  });

  it("keeps what a guest comes to find about the emails in a section of its own", () => {
    const start = body.indexOf("<Sub>Emails about the wedding</Sub>");
    const end = body.indexOf("<Section>If a guest is bringing you</Section>");
    expect(start).toBeGreaterThan(body.indexOf("Why it is used, and on what basis"));
    expect(end).toBeGreaterThan(start);
    const section = body.slice(start, end);
    for (const lead of [
      "The first email.",
      "Stopping.",
      "Starting again.",
      "If you link a Musubi account.",
    ]) {
      expect(section).toContain(`<strong>${lead}</strong>`);
    }
    for (const paragraph of section.match(/<(p|li)>[\s\S]*?<\/\1>/g) ?? []) {
      expect(paragraph.split(/\s+/).length).toBeLessThan(70);
    }
  });

  it("says who on an invitation, and of the hosts, can see that emails to an address are stopped", () => {
    expect(body).toMatch(
      phrase(
        "It also shows them if someone on your invitation stopped emails to that address, or if a stop link deleted it",
      ),
    );
    expect(body).toMatch(
      phrase(
        "Your hosts see when a stop link was used for an address on their guest list, and are told so if they add it again, unless the link was in an email to a Musubi account.",
      ),
    );
  });

  it("says how visits are counted in the approved words, and where to switch it off", () => {
    const flat = body.replace(/\s+/g, " ");
    expect(flat).toContain(
      "We count visits with Cloudflare Web Analytics, to see which pages are used and how fast they load. It records the address of the page and the country you visit from. It sets no cookies and we do not use it to identify you or to follow you to other sites.",
    );
    expect(flat).toContain(
      "To switch it off, open <strong>Privacy choices</strong> in the footer of any page of the site and turn off <strong>{CATEGORY_META.visits.title}</strong>.",
    );
    expect(flat).not.toMatch(/no analytics/i);
    expect(flat).toContain(
      "The counts go to {vendor.transfer}, which also receives your IP address and browser details",
    );
    expect(source).toContain("gatedVendorsInCategory('visits')");
  });

  it("names the visit counts among what is collected, and gives their purpose and basis", () => {
    const entries = body.split("<strong>Visit counts</strong>");
    expect(entries).toHaveLength(3);
    expect(entries[1]!.replace(/\s+/g, " ")).toContain("the browser and system version");
    expect(entries[2]!.replace(/\s+/g, " ")).toContain("our legitimate interest");
  });

  it("says how long Cloudflare keeps the visit counts, and how far back we can see", () => {
    const kept = body.slice(body.indexOf("<Section>How long it is kept</Section>"));
    expect(kept).toMatch(
      phrase(
        "Visit counts are kept by Cloudflare: every count for <strong>7 days</strong>, and a sample of them after that. We can see up to the last six months.",
      ),
    );
  });

  it("claims no personal/household exemption from the Privacy Act", () => {
    expect(body).not.toMatch(/outside the strict reach/i);
    expect(body).not.toMatch(/not as a business/i);
  });

  it("states a lawful basis for the protected dietary field", () => {
    expect(body).toMatch(/explicit consent/i);
    expect(body).toContain("Art. 9(2)(a)");
    expect(body).toContain("APP 3.3");
  });

  it("states the retention window the sweep actually enforces", () => {
    expect(body).toContain("1 year after the final wedding event");
    expect(body).toMatch(/up to 30 days later/);
    expect(body).toMatch(
      phrase(
        "If the wedding has no events, or we cannot read the date of one of them, guest information is deleted 3 years after your hosts created the wedding",
      ),
    );
    expect(body).toMatch(phrase("whatever the other events’ dates"));
    expect(body).not.toMatch(/whichever is later/);
  });

  it("says deleted information can stay in the restore copies for 30 days", () => {
    expect(body).toMatch(
      phrase(
        "Deleted information can stay in our database provider’s restore copies for up to 30 days.",
      ),
    );
    expect(body).not.toMatch(/permanently removed/);
  });

  it("names the gift record the hosts keep after the year, and gifts as collected", () => {
    expect(body).toContain("Gifts, if you give one through the registry");
    expect(body).toMatch(/your hosts keep a record of their gifts with no names in it/);
    expect(body).toMatch(/the amount, currency and day of\s+each money gift/);
  });

  it("says Stripe takes a money gift on the hosts' account and sees the card, not cire", () => {
    expect(body).toMatch(
      /the payment is taken by <strong>Stripe<\/strong>\s+on your hosts’ own Stripe account/,
    );
    expect(body).toMatch(/Stripe collects your card details and the name and\s+email you give it/);
    expect(body).toMatch(/we never see your card/);
  });

  it("names the RSVP change record and its 90-day window", () => {
    expect(body).toContain("When your household’s replies changed");
    expect(body).toMatch(/kept for\s+<strong>90 days<\/strong>/);
  });

  it("names the record of which member sent each reply, and who sees it", () => {
    expect(body).toContain("Which of you sent each reply");
    expect(body).toMatch(/Answered by[\s\S]{0,80}your hosts see it too/);
  });

  it("names where the data is held and flags the transfer out of the EEA/UK", () => {
    expect(body).toMatch(/primary region is <strong>Oceania<\/strong>/);
    expect(body).toMatch(phrase("hosted by Cloudflare in its Oceania region"));
    expect(body).toMatch(phrase("read-only copies of that database in other regions"));
    expect(body).toMatch(phrase("which it chooses and can change"));
    expect(body).toMatch(
      phrase(
        "The guest-list spreadsheets your hosts upload, and the notes we keep for 31 days in case we restore our database, are stored by Cloudflare in Eastern North America.",
      ),
    );
    expect(body).not.toMatch(/Sydney/);
    expect(body).toMatch(phrase("transferred outside that area to Oceania and elsewhere"));
  });

  it("tells a person a guest brings where their details came from and what they can do", () => {
    expect(body).toContain("If a guest is bringing you");
    expect(body).toMatch(/the guest who is\s+bringing you gave us your name/);
    expect(body).toMatch(/confirmation of the guest who is\s+bringing you that you agreed/);
    expect(body).toMatch(/do not need a code to\s+use them/);
    expect(body).toMatch(/remove you until RSVPs close/);
    expect(body).not.toContain(
      "You only ever fill in details for the members of your own household.",
    );
  });

  it("tells a person a guest brings that a host may record their reply, and on whose confirmation", () => {
    expect(body).toMatch(
      phrase(
        "One of your hosts may also record your RSVP, dietary requirements, meal choice and answers on your behalf",
      ),
    );
    expect(body).toMatch(
      phrase("when they record any of the last three, what is stored is their confirmation"),
    );
  });

  it("names the email address, its basis, who sees it, and how to withdraw it", () => {
    expect(body).toMatch(phrase("Your email address, if you or your hosts add one"));
    expect(body).toMatch(phrase("The basis is your consent"));
    expect(body).toMatch(
      phrase("never shows one member’s address to someone who says they are another"),
    );
    expect(body).toMatch(
      phrase("Remove the address on your invitation to withdraw it at any time, and we delete it"),
    );
    expect(body).toMatch(
      phrase(
        "After that we will not email it to you about this wedding, even if it is added again, unless you add it back yourself",
      ),
    );
    expect(body).toMatch(
      phrase("if your hosts added it, we will not email it to anyone else at the wedding either"),
    );
    expect(body).toMatch(
      phrase(
        "When you remove your email address, replace one your hosts added, or use the stop link in an email sent to it, the address comes off the guest list at once",
      ),
    );
    expect(body).toMatch(
      phrase("We keep a fingerprint of the removed address, not the address itself"),
    );
    expect(body).toMatch(
      phrase(
        "when you confirm that you want the emails again. When you use a stop link we also keep that fingerprint, with the wedding, the time and, when the email went to your Musubi account, that account, in a separate store for 31 days, so that if we ever restore our database to an earlier point we can stop the emails again. It is deleted after those 31 days, whatever you do next.",
      ),
    );
    expect(body).toMatch(
      phrase(
        "whatever you do next. When you remove the link to your Musubi account on your invitation, we also keep a note of it there for 31 days, with the wedding, your place on the guest list, that account and the time. When you remove your links with Remove my Cire data, the note holds your account, the identifiers of its profiles and the times instead. We keep these notes so that if we ever restore our database to an earlier point we can remove the link again. They are deleted after those 31 days, whatever you do next. When your hosts replace your household’s code, we keep a note of that there for 31 days too, with the wedding, the time and, when they replaced only yours, your household, so that if we ever restore our database to an earlier point we can replace the old code again. For an address you added",
      ),
    );
    expect(body).toMatch(
      phrase(
        "For an address you added and removed yourself, the fingerprint applies to you alone: your hosts are told if they add it back for you",
      ),
    );
    expect(body).toMatch(
      phrase(
        "names, RSVPs, dietary needs, meal choices, answers to your hosts’ questions, email addresses — is deleted",
      ),
    );
    expect(body).toMatch(phrase("or to your email address being used"));
  });

  it("says a no removes dietary needs, a meal choice and answers, a maybe hides the last two from the hosts until a yes, and how to withdraw", () => {
    expect(body).toMatch(
      phrase(
        "If your reply changes to not coming, we delete your dietary requirements, your meal choice and your own answers for that event, whoever records it",
      ),
    );
    expect(body).toMatch(
      phrase(
        "go once everyone in it who is invited to that event has said no, and no guest you bring is coming",
      ),
    );
    expect(body).toMatch(
      phrase(
        "stop showing to your hosts, though they can tell that some are kept, and your invitation still shows them to your household",
      ),
    );
    expect(body).toMatch(
      phrase("They show to your hosts again if your reply becomes a yes, whoever records it"),
    );
    expect(body).toMatch(
      phrase(
        "clearing the answer on your invitation, or by replying that you are not coming, while RSVPs are open, or by asking your hosts or us at any time",
      ),
    );
    expect(body).not.toMatch(phrase("We keep them with your reply"));
  });

  it("says which site it means by the site", () => {
    expect(body).toMatch(
      /Each wedding invitation sent with Cire is a private website\s+\(“the site”/,
    );
    expect(body).not.toMatch(/through this site/);
  });

  it("names where a guest sits among what is held, and that other guests never see it", () => {
    expect(body).toMatch(phrase("Where you sit, if your hosts plan seating"));
    expect(body).toMatch(phrase("may print it or send it to the venue; other guests never do."));
  });

  it("says a host may use an AI assistant, and what about the guest it can read", () => {
    const start = body.indexOf("<Section>Who can see it</Section>");
    expect(start).toBeGreaterThan(-1);
    const first = body.slice(start, body.indexOf("</p>", start));
    expect(first).toMatch(
      phrase(
        "Your hosts choose who that is; we don’t. A host may also use an AI assistant they run in their own browser. It can read what that host can see about you, such as your name, your household, the events you are invited to, your replies, and any dietary requirements, meal choice, answer or email address on the page they have open.",
      ),
    );
  });

  it("publishes no notes addressed to the site owner", () => {
    expect(body).not.toContain("Note for the site owner");
    expect(body).not.toContain("owner-note");
  });

  it("says a change shows on the page and its date, and promises no email", () => {
    const start = body.indexOf("<Section>Changes to this notice</Section>");
    expect(start).toBeGreaterThan(-1);
    const next = body.indexOf("<Section>", start + 1);
    const changes = body.slice(start, next === -1 ? undefined : next);
    expect(changes).toMatch(
      phrase("this page is updated and the “last updated” date above revised."),
    );
    expect(changes).not.toMatch(/e-?mail/i);
  });
});
