import guestNotice from "@cire/ui/guest-privacy-notice.astro?raw";
import { IDENTITY_FIELD_NAMES, LEGAL_ENTITY, isPlaceholder } from "@shared/legal";
import { describe, expect, it } from "vitest";

import footer from "../src/components/MarketingFooter.astro?raw";
import guestsPage from "../src/pages/privacy/guests.astro?raw";
import hosts from "../src/pages/privacy/hosts.astro?raw";
import privacy from "../src/pages/privacy/index.astro?raw";
import vendors from "../src/pages/privacy/vendors.astro?raw";
import refunds from "../src/pages/refunds.astro?raw";
import terms from "../src/pages/terms.astro?raw";

const guests = `${guestsPage}\n${guestNotice}`;

const legalPages = {
  terms,
  privacy,
  "privacy/hosts": hosts,
  "privacy/guests": guests,
  "privacy/vendors": vendors,
  refunds,
};

const footerPages = ["terms", "privacy", "refunds"] as const;

const IDENTITY = IDENTITY_FIELD_NAMES;

function gateFields(source: string): string[] {
  const call = source.match(/draftPending\(([\s\S]*?)\)/);
  return call ? [...call[1].matchAll(/LEGAL_ENTITY\.(\w+)/g)].map((m) => m[1]) : [];
}

function renderedFields(source: string): string[] {
  const body = source.replace(/draftPending\(([\s\S]*?)\)/, "");
  return [...new Set([...body.matchAll(/LEGAL_ENTITY\.(\w+)/g)].map((m) => m[1]))];
}

describe("legal pages", () => {
  for (const [name, source] of Object.entries(legalPages)) {
    it(`${name} gates its banner on every field it publishes`, () => {
      const covered = new Set<string>([...IDENTITY, ...gateFields(source)]);
      expect(renderedFields(source).filter((f) => !covered.has(f))).toEqual([]);
    });

    it(`${name} is still flagged a draft while any field it publishes is unfilled`, () => {
      const unfilled = renderedFields(source).filter((f) =>
        isPlaceholder(LEGAL_ENTITY[f as keyof typeof LEGAL_ENTITY]),
      );
      if (unfilled.length === 0) return;
      expect(source).toContain("{draft && (");
      expect(source).toContain("draft-banner");
    });
  }

  it("the hosts' notice names the guest-email attestation and its limits", () => {
    const text = hosts.replace(/\s+/g, " ");
    expect(text).toMatch(/you confirm that the guest agreed to get emails about the wedding/);
    expect(text).toMatch(
      /you also agree to pass our <a href="\/privacy\/guests\/">guest privacy notice<\/a> on to them/,
    );
    expect(text).toMatch(
      /once they remove or replace it, we do not email it about the wedding again, even if it is added back/,
    );
    expect(text).toMatch(/You cannot change an address a guest added themselves, only remove it/);
    expect(text).toMatch(
      /When someone uses it, we delete that address from your guest list and show you that it was unsubscribed, unless the email went to a guest(’|&rsquo;)s linked Musubi account\./,
    );
    expect(text).toMatch(
      /the only email we then send there asks them to confirm that they want your wedding&rsquo;s emails/,
    );
    expect(text).toMatch(
      /our legitimate interest, and the couple&rsquo;s, in being able to show the consent/,
    );
  });

  it("the hosts' notice and the overview state both retention bounds and the hold-back", () => {
    for (const page of [hosts, privacy].map(flat)) {
      expect(page).toMatch(/one year after the wedding&rsquo;s final event/);
      expect(page).toMatch(
        /If the wedding has no events, or we cannot read the date of one of them, guest information is deleted three years/,
      );
      expect(page).toMatch(
        /three years after the wedding was created instead, whatever the other events&rsquo; dates/,
      );
      expect(page).not.toMatch(/whichever is later/);
      expect(page.indexOf("up to 30 days later")).toBeGreaterThan(
        page.indexOf("whatever the other events"),
      );
    }
    expect(flat(hosts)).toMatch(
      /removing every event deletes its guest information at the next daily run/,
    );
  });

  it("the hosts' notice names Resend as the sender of the wedding's emails to guests", () => {
    expect(flat(hosts)).toMatch(
      /<strong>Resend<\/strong> \(United States\) — transactional email delivery[^<]*It also delivers the emails your wedding sends its guests\./,
    );
  });

  it("the hosts' notice says an AI assistant a host runs can read the portal, apart from our providers", () => {
    const shared = section(hosts, "Who we share it with");
    const said = shared.indexOf(
      "<p> An AI assistant you run in your own browser can read what the portal shows you, and can ask it for your guests, replies and tasks. You choose the assistant, and what it keeps is between you and whoever provides it. </p>",
    );
    expect(said).toBeGreaterThan(shared.indexOf("</ul>"));
  });

  it("the hosts' notice says why a guest is mailed at a linked account's address, and that hosts never see it", () => {
    expect(flat(hosts)).toMatch(
      /at that account(’|&rsquo;)s address (—|&mdash;) your legitimate interest in reaching a guest where they use the account they linked\. We never show you that address, and you cannot remove the link\. If the guest stops the emails to that account, we tell you that they stopped your wedding(’|&rsquo;)s emails, but not the address\. If that address is on another guest, or you add it for one, the send can show it as sent when we sent it nothing or only asked them to confirm\./,
    );
  });

  it("the hosts' notice names the gift record the couple keep after the guest data goes", () => {
    expect(hosts).toMatch(/the couple keep a record of their gifts with no guest names in it/);
    expect(hosts).toMatch(/the amount, currency and day of each money gift/);
    expect(hosts).toMatch(/up to 30 days later/);
  });

  it("the hosts' notice says the wedding team sees each organiser's photo and the tasks they hold", () => {
    expect(hosts).toMatch(/everyone on a wedding/);
    expect(hosts).toMatch(/musubi name, handle and profile photo/);
    expect(hosts).toMatch(/which checklist tasks each of you holds/);
  });

  it("the hosts' notice names seating charts and table assignments", () => {
    expect(hosts).toMatch(/checklists,\s+budgets and seating charts you create/);
    expect(hosts).toMatch(/which table each guest sits at/);
  });

  it("each organiser-facing page says where Cloudflare holds the data", () => {
    for (const page of [privacy, hosts, vendors].map(flat)) {
      expect(page).toMatch(/primary region is (<strong>)?Oceania/);
      expect(page).toMatch(/read-only copies/);
      expect(page).toMatch(/which (it|Cloudflare) chooses and can change/);
      expect(page).not.toMatch(/sign-in state in Oceania/);
    }
    for (const page of [privacy, hosts].map(flat)) {
      expect(page).toMatch(/in Eastern North America/);
    }
    expect(flat(vendors)).not.toMatch(/Eastern North America/);
    for (const page of [hosts, vendors].map(flat)) {
      expect(page).toMatch(/hold your sign-in sessions too/);
      expect(page).toMatch(/transferred out of that area to Oceania and elsewhere/);
    }
    expect(flat(hosts)).toMatch(/live updates/);
  });

  it("the privacy pages say cached image copies can outlive removal", () => {
    expect(flat(privacy)).toMatch(
      /copies of images are cached where they are viewed, for up to a year/,
    );
    expect(flat(hosts)).toMatch(/Removing a file deletes the stored file/);
    expect(flat(hosts)).toMatch(/up to a year after they were stored/);
    expect(flat(hosts)).toMatch(/link thumbnails for up to 30 days/);
    expect(flat(hosts)).not.toMatch(/removed when you ask us to\./);
  });

  it("the hosts' notice says what deleting the Musubi account does to a wedding", () => {
    const text = hosts.replace(/\s+/g, " ");
    expect(text).toMatch(/or 7 days after you ask to delete your Musubi account/);
    expect(text).toMatch(/we remove your place on each wedding/);
    expect(text).toMatch(/A wedding with another owner stays with them/);
    expect(text).toMatch(
      /A wedding you are the only owner of when the deletion happens is deleted, with its guest information/,
    );
    expect(text).toMatch(
      /add another owner to each wedding you are the only owner of, or to agree to its deletion/,
    );
    expect(text).toMatch(/download a wedding you want to keep from its settings/i);
    expect(text).toMatch(/waits while a payment or gift for it is still being settled/);
    expect(text).not.toMatch(/keeps? nothing/);
  });

  it("the hosts' notice names the portal's own way to remove Cire data", () => {
    const text = hosts.replace(/\s+/g, " ");
    expect(text).toMatch(
      /You can also remove your Cire data yourself, and keep your Musubi account, from Remove my Cire data in the organiser portal&rsquo;s account menu\./,
    );
  });

  it("footer links every legal page", () => {
    for (const name of footerPages) {
      expect(footer).toMatch(new RegExp(`href: ['"]/${name}/['"]`));
    }
  });

  it("privacy pages name the privacy mailbox, terms and refunds the support one", () => {
    for (const page of [privacy, hosts, vendors, guestNotice]) {
      expect(page).toContain("LEGAL_ENTITY.privacyEmail");
      expect(page).not.toContain("LEGAL_ENTITY.supportEmail");
    }
    for (const page of [terms, refunds]) {
      expect(page).toContain("LEGAL_ENTITY.supportEmail");
      expect(page).not.toContain("LEGAL_ENTITY.privacyEmail");
    }
  });

  it.each([
    ["the overview", privacy, "this site"],
    ["the hosts' notice", hosts, "this site and the organiser portal"],
    ["the vendors' notice", vendors, "this site and the vendor portal"],
    ["the guests' notice", guestNotice, "this site"],
  ])("%s names the cookie Cloudflare sets, in the approved words", (_name, page, hosted) => {
    expect(flat(page)).toContain(
      `<p> Cloudflare, which hosts ${hosted}, checks that visits come from people and not automated programs. It runs a short script in your browser and keeps the result in a cookie named cf_clearance for up to a year. We do not use it for advertising or to follow you to other sites. </p>`,
    );
  });

  it("the overview says what the cookies are for", () => {
    expect(flat(privacy)).toContain(
      "use only the cookies the service needs to work and to keep out automated programs.</li>",
    );
  });

  it.each([
    ["hosts'", hosts, "organisers and guests"],
    ["vendors'", vendors, "organisers, vendors and guests"],
  ])("the %s notice says what its cookies are for", (_name, page, people) => {
    expect(section(page, "Cookies")).toContain(
      `<p> We use only the cookies the service needs to work (such as session cookies for signed-in ${people}) and to keep out automated programs. No advertising or cross-site tracking cookies. </p>`,
    );
  });

  it("no page says a separate merchant of record sells the plans", () => {
    for (const page of Object.values(legalPages)) {
      expect(flat(page)).not.toMatch(/merchant of record/i);
    }
    expect(flat(terms)).toMatch(/Stripe takes the payment/);
    expect(flat(hosts)).toMatch(/<strong>Stripe<\/strong>/);
  });

  it("pages describe plans, not add-ons, and the free plan as it is", () => {
    for (const page of [terms, refunds, privacy, hosts, vendors]) {
      expect(flat(page)).not.toMatch(/add-on|AI features/i);
    }
    const free = flat(terms).match(/<li>The free plan[\s\S]*?<\/li>/)?.[0] ?? "";
    expect(free).not.toBe("");
    expect(free).not.toMatch(/budget|checklist/i);
    expect(flat(terms)).toMatch(/Gold and Crimson/);
  });

  it("no notice says pages load fonts from Google", () => {
    for (const page of [hosts, vendors, privacy]) {
      expect(page).not.toMatch(/Google Fonts|fonts from Google/i);
    }
  });

  it("the terms state the cap, the refund carve-out, the age and the courts", () => {
    const text = flat(terms);
    expect(text).toMatch(/limited to AUD 100/);
    expect(text).toMatch(
      /does not reduce a refund under our <a href="\/refunds\/">Refund Policy<\/a>/,
    );
    expect(text).toMatch(/18 or older/);
    expect(text).toMatch(/the courts of that state have non-exclusive jurisdiction/);
    expect(text).toMatch(/Prices include GST/);
    expect(text).toMatch(/vendor\.cireweddings\.com/);
    expect(text).not.toMatch(/re-suppl/);
  });

  it("the hosts' notice says what purchase records are kept, and for how long", () => {
    const text = flat(hosts);
    expect(text).not.toMatch(/anonymous/i);
    expect(text).toMatch(/seven years/);
    expect(text).toMatch(/no set end date/);
    expect(text).toMatch(/can be matched to the payment/);
    expect(text).toMatch(/Stripe collects your identity and business details directly/);
    expect(text).toMatch(/which owner connected it/);
    expect(text).toMatch(/18 or older/);
  });

  it("names each mailbox as a link", () => {
    for (const page of [terms, refunds, privacy, hosts, vendors]) {
      const plain = flat(page).match(
        /(?<!mailto:\$\{LEGAL_ENTITY\.\w+\}`\}> ?)<span class=\{ph\(LEGAL_ENTITY\.(privacy|support)Email\)\}>/g,
      );
      expect(plain).toBeNull();
    }
  });

  it("the vendors' notice says when a claim link stops, and who sees the address before a claim", () => {
    const text = flat(vendors);
    expect(text).toContain(
      "A claim link stops working seven days after it is made, or sooner if the couple changes the address your invite goes to. Its record is deleted within a day of that.",
    );
    expect(text).toContain(
      "Until you claim a listing a couple created, that couple and the co-hosts who share their planning can see the email address your invite goes to.",
    );
  });

  it.each([
    ["the overview", privacy],
    ["the hosts' notice", hosts],
    ["the guests' notice", guestNotice],
    ["the vendors' notice", vendors],
  ])("%s says how a person in a listing's photo asks for it to go", (_name, page) => {
    const rights = flat(page).split(/Your rights(?:, and who to contact)?<\//)[1]!;
    expect(rights).toMatch(
      /in a photo on a vendor(?:’|&rsquo;)s listing[^<]*take it off[^<]*which vendor and which photo[^<]*<a href=\{`mailto:\$\{LEGAL_ENTITY\.privacyEmail\}`\}>/,
    );
  });

  it("the vendors' notice says a photo can go because someone in it asked", () => {
    expect(section(vendors, "Your vendor account", ' id="your-vendor-account"')).toContain(
      "If someone in one of your photos asks us to, we can take that photo off your listing, and we tell you when we do.",
    );
  });

  it("the vendors' notice states the age to run a listing", () => {
    expect(flat(vendors)).toMatch(/18 or older/);
  });

  it("the hosts' and vendors' notices say how long deleted information stays in restore copies", () => {
    for (const page of [hosts, vendors].map(flat)) {
      expect(page).toMatch(
        /Deleted information can stay in our database provider&rsquo;s restore copies for up to 30 days\./,
      );
    }
  });

  it("the hosts' notice says a daily summary turned off is noted for 31 days, against a restore", () => {
    expect(flat(hosts)).toContain(
      "restore copies for up to 30 days. When you turn off the daily RSVP summary, we also keep a note of it for 31 days in a separate store, with the wedding, your profile&rsquo;s identifier and the time, so that if we ever restore our database to an earlier point we can turn it off again. We delete the note after those 31 days, even if you remove your Cire data or delete your Musubi account before then.",
    );
    expect(flat(hosts)).toContain(
      "Files &mdash; the images and spreadsheets you upload, and the copies we keep so a change can be undone &mdash; and the notes we keep for 31 days in case we restore our database are stored by Cloudflare in Eastern North America, and resized copies",
    );
  });

  it("the terms say their date changes and a change that matters is emailed", () => {
    const changes = section(terms, "Changes to these terms");
    expect(changes).toMatch(/The &ldquo;last updated&rdquo; date above changes when we do/);
    expect(changes).toMatch(/If you use Cire with a Musubi account/);
    expect(changes).toMatch(/a change matters/);
    expect(changes).toMatch(/email that account&rsquo;s address/);
    expect(changes).toMatch(/before it takes effect/);
    expect(changes).not.toMatch(/notified on the site/);
  });

  it("the hosts' notice says the removal waits for a payout account's holder to hand it on", () => {
    const text = flat(hosts);
    expect(text).toMatch(
      /If you connected the Stripe account a wedding&rsquo;s money gifts are paid/,
    );
    expect(text).toMatch(/hand money gifts to another owner or disconnect the account/);
    expect(text).toMatch(/until you do, Remove my Cire data will not run/);
    expect(text).toMatch(/keep only your owner place on\s+that wedding/);
    expect(text).toMatch(/you are still an owner there, and get the emails Cire sends/);
  });

  it("the hosts' notice says an enquiry to a vendor without a subscription goes by email with the sender's address", () => {
    const collected = section(hosts, "What we collect");
    expect(collected).toMatch(
      /If the organisation that owns the listing has no Cire Vendor Pro subscription when you send the enquiry, we email it to them instead, with the email address on your account, and their reply goes to that address/,
    );
    expect(collected).toMatch(
      /If an organisation claims the listing without a subscription, an enquiry that waited for it is emailed without your address/,
    );
    expect(collected).toMatch(
      /An enquiry to a listing that no Musubi organisation owns waits in Cire until a claim to the listing is confirmed, and when the listing has an email address we also email the enquiry there/,
    );
    const shared = section(hosts, "Who we share it with");
    expect(shared).toMatch(
      /The vendor you enquire with<\/strong> — an enquiry is sent to that supplier, in some cases by email with the email address on your account/,
    );
    expect(shared).toMatch(
      /including vendor claim invitations and the enquiries we email to vendors/,
    );
  });

  it("both notices say an enquiry carries only the event details the couple chose", () => {
    const collected = section(hosts, "What we collect");
    expect(collected).toMatch(
      /You can also choose to send the dates of your events, the names of those events, the area and about how many guests you expect\. We send none of these unless you choose it/,
    );
    expect(collected).toMatch(/name can say something about your faith or culture/);
    expect(section(hosts, "Who we share it with")).toMatch(
      /with any event dates, event names, area and guest number you chose to send/,
    );
    expect(section(vendors, "What we collect")).toMatch(
      /with any event dates, event names, area and guest number the couple chose to send/,
    );
  });

  it("the terms give every plan the vendor directory and enquiries", () => {
    expect(section(terms, "Plans")).toContain(
      "guest import, for up to 100 guests. Every plan can browse the vendor directory and write to vendors, up to 20 new enquiries in 24 hours for each wedding, and up to 40 new enquiries in 24 hours across the weddings you made and are still part of.</li>",
    );
  });

  it("the refund policy says what locks and what stays open after a Crimson refund", () => {
    expect(section(refunds, "How refunds are processed")).toContain(
      "which your guests stop seeing. Your own vendor list locks too. The vendor directory and your enquiries stay open on every plan. Nothing on the wedding is deleted",
    );
  });

  it("the vendors' notice says couples on any plan see a listing", () => {
    expect(section(vendors, "Your vendor account", ' id="your-vendor-account"')).toContain(
      "once your listing is live, couples planning a wedding on Cire, on any plan, and the co-hosts who share their planning, can find it and see everything on it, your email and phone number included.",
    );
    expect(flat(vendors)).not.toMatch(/Crimson/);
  });

  it("the vendors' notice says how long a couple's copy stays, on every plan", () => {
    expect(section(vendors, "Your vendor account", ' id="your-vendor-account"')).toContain(
      "any quote in their list of vendors or budget — stays with their wedding until the wedding is permanently deleted, or until they remove it. Any couple can delete an enquiry. A couple whose plan includes a list of vendors can also remove you from it, which deletes the enquiry too.</li>",
    );
    expect(section(vendors, "Your vendor account", ' id="your-vendor-account"')).toContain(
      "they stay even when the couple deletes the enquiry or their wedding.",
    );
  });

  it("the vendors' notice says a couple adds a quote to their budget only if their plan includes it", () => {
    expect(section(vendors, "Your vendor account", ' id="your-vendor-account"')).toContain(
      "A quote is also saved in the couple&rsquo;s list of vendors and, if their plan includes it, they can add it to their budget.",
    );
  });

  it("the hosts' notice says what is kept to hold the limit on enquiries, and until when", () => {
    expect(section(hosts, "What we collect")).toContain(
      "A wedding can send up to 20 new enquiries in 24 hours, no more than one of them to the same listing. If you made more than one wedding, what you send from them has a second limit: up to 40 new enquiries in 24 hours across the weddings you made and are still part of, counting those a co-host sent, and no more than one to the same listing. We keep which listings your wedding wrote to, and when each was last sent an enquiry or an email about one, to hold these limits, even if you remove the vendor. We delete it when your wedding next sends an enquiry a day or more later, or with the wedding.",
    );
  });

  it("the hosts' notice says how long an enquiry stays, and what is left of it after", () => {
    expect(section(hosts, "What we collect")).toContain(
      "The enquiry itself, with everything you sent in it, stays until an owner or editor deletes it, which every plan allows, until you remove the vendor from your list, until the wedding is deleted or, while no conversation has opened, until whoever sent it removes their Cire data. The messages of a conversation that has opened stay after that, though nobody can open it in Cire: when someone who wrote in it deletes their Musubi account, the words they wrote are erased.</li>",
    );
  });
});

function section(page: string, heading: string, attributes = ""): string {
  const text = flat(page);
  const open = `<h2${attributes}>${heading}</h2>`;
  const start = text.indexOf(open);
  expect(start).toBeGreaterThan(-1);
  const end = text.indexOf("<h2>", start + open.length);
  return text.slice(start, end === -1 ? undefined : end);
}

function flat(page: string): string {
  return page.replace(/\s+/g, " ");
}
